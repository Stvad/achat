// What a notification says about messages: who wrote, and the text or what it is. All of it was
// written by other people. Phones show it as plain text, so line breaks and spaces are all there is
// to tell who said what: only what's written here begins at the margin, once there are several people.
{
  /** How many rows Android shows of a notification that's opened up (`config_notificationLongTextMaxLineCount`, from version 15 on), and about how
   *  many letters fit in each. It cuts the rest off at the end, where the newest message is, and doesn't say so. */
  const [ROWS, PER_ROW] = [10, 40]
  const LONGEST = ROWS * PER_ROW
  const MESSAGES = 6
  /** Android takes the spaces at both ends of a line away, makes one of several, and leaves out empty lines (`NotificationBigTextNormalizer.java`).
   *  It keeps this character, which has no width. */
  const KEPT = '\u200E'
  const INDENT = `${KEPT} `.repeat(4)
  /** As wide as so many letters. */
  const INDENTED = 2
  // The words of the room list (src/chat/words.ts).
  const KIND = {'m.image': 'Photo', 'm.video': 'Video', 'm.audio': 'Audio', 'm.file': 'File', 'm.location': 'Location'}

  const NO_CALLS = 'achat can’t take calls yet'
  /** Between two people, and of Element Call under both of its names (src/chat/calls.ts). */
  const CALLS = ['m.call.invite', 'org.matrix.msc4075.rtc.notification', 'm.rtc.notification']

  /** Looks like a space, but isn't one to JavaScript. */
  const BLANK = '\\u2800\\u3164\\u115F\\u1160\\uFFA0\\uFFF9-\\uFFFB'
  const GAPS = new RegExp(`[\\u0000-\\u001F\\u007F-\\u009F\\s${BLANK}]+`, 'g')
  const EDGES = /^[\s\p{Default_Ignorable_Code_Point}]+|\s+$/gu
  /** On one line that begins with something to see, and without what turns the direction of other text around. Never several spaces in a row, also with
   *  nothing to see between them: where a row is full, the next word would stand at the margin. */
  const tidy = text => text.replace(/[\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069]/g, '').replace(GAPS, ' ').replace(/ [ \p{Default_Ignorable_Code_Point}]* /gu, ' ').replace(EDGES, '')
  /** The beginning, up to between two words, unless the last one is as long as an address. */
  const beginning = (chars, most) => {
    const some = chars.slice(0, most).join('')
    return chars[most] === ' ' ? some : some.replace(/ [^ ]{0,30}$/, '')
  }
  const cut = (text, most) => {
    const chars = [...text]
    return chars.length > most ? `${beginning(chars, most)}…` : text
  }
  const oneLine = (text, most = LONGEST) => (typeof text === 'string' ? cut(tidy(text), most) : '')
  /** For a name. It could be so long that it leaves no room. One that's cut already stays as it is. */
  const nameOf = text => {
    const name = oneLine(text)
    return [...name].length > 2 * PER_ROW ? cut(name, 2 * PER_ROW - 1) : name
  }
  /** For what stands between quotation marks. */
  const withoutQuotationMarks = text => text.replace(/[“„«]/g, '‘').replace(/[”‟»]/g, '’')

  /** Older apps put the message that a reply answers before it, as quoted lines. */
  const withoutQuote = ({body, 'm.relates_to': relation}) =>
    typeof body === 'string' && relation?.['m.in_reply_to'] ? body.replace(/^(> .*(\n|$))+\n?/, '') : body

  // As in shared/markdown.ts: marks count only around words, so 2*3*4 and snake_case_names stay as they are.
  const MARKS = ['\\*\\*\\*', '\\*\\*', '__', '~~', '\\*', '_']
    .map(mark => new RegExp(`(?<![\\p{L}\\p{N}${mark}\\\\])${mark}(?=[^\\s${mark}])(.{1,${LONGEST}}?)(?<=[^\\s])${mark}(?![\\p{L}\\p{N}${mark}])`, 'gsu'))
  /** Between the head of a table and the rest, or across the page. */
  const isRule = line => /^[-|: ]+$/.test(line) && line.includes('---')
  /** The words of one line of Markdown. */
  const withoutMarks = line => {
    if (isRule(line.trim())) return ''
    const whole = [] // code and addresses, which have such marks of their own
    const keep = text => `\uE000${whole.push(text) - 1}\uE001`
    const text = line.replace(/[\uE000\uE001]/g, '').replace(/(`+)([^`]+)\1/g, (_, marks, code) => keep(code))
      .replace(/\[([^[\]]+)\]\(https?:\/\/(?:[^\s()]|\([^\s()]*\))+\)/g, '$1').replace(/https?:\/\/[^\s\uE000]+/g, keep)
      .replace(/^\s{0,3}#{1,6}\s+/, '').replace(/^(\s*)[-*+]\s+/, '$1• ')
    return MARKS.reduce((words, mark) => words.replace(mark, '$1'), text).replace(/\uE000(\d+)\uE001/g, (_, at) => whole[at])
  }

  const FENCE = /^`{3,}[\w+#-]*$/
  /** How our Claude marks what others say, however it's sent. */
  const CLAUDES = /^\s*│ ?/
  /** The lines of a text as the writer made them, with one empty line at most between two, and no more than `toBody` could need. Each line of a
   *  quotation begins with a quotation mark, as it does in books, or nobody could tell where it ends. */
  const inLines = (body, isFormatted) => {
    if (typeof body !== 'string') return ''
    const lines = []
    /** Whether a block of code has begun, and if so, in a quotation or not. */
    let code = null
    let [length, isApart] = [0, false]
    // Much more than fits, but not so much that somebody could keep the phone busy with it.
    for (const long of body.slice(0, 20 * LONGEST).split(/\r\n?|[\n\v\f\u0085\u2028\u2029]/)) {
      const line = long.slice(0, 3 * LONGEST)
      const words = line.replace(isFormatted && code !== 'plain' ? /^\s*(│|>) ?/ : CLAUDES, '')
      const isQuote = words !== line
      const place = isQuote ? 'quoted' : 'plain'
      if (code === 'quoted' && !isQuote) code = null // it ends with the quotation
      if (isFormatted && FENCE.test(words.trim()) && (code === null || code === place)) {
        code = code === null ? place : null
        continue
      }
      const text = tidy(isFormatted && code !== place ? withoutMarks(words) : words)
      if (!tidy(words)) isApart = true
      if (!text) continue
      lines.push({isQuote, isApart, text: line === long ? text : `${text}…`})
      isApart = false
      length += text.length
      if (lines.length > ROWS || length > 2 * LONGEST) break
    }
    return lines.map(({isQuote, isApart, text}, i) =>
      `${i && isApart ? '\n' : ''}${isQuote ? `“${withoutQuotationMarks(text)}${lines[i + 1]?.isQuote ? '' : '”'}` : text}`).join('\n')
  }

  /** Whether its sender hid some of the words. `body` has them all, and nothing here can read HTML well enough to say which.
   *  Any case counts, as in HTML. */
  const hidesWords = ({formatted_body: html}) => typeof html === 'string' && /data-mx-spoiler/i.test(html)

  /** Empty if there's nothing to say but that a message came. */
  const describe = (type, content) => {
    if (typeof content !== 'object' || content === null) return ''
    if (type === 'm.sticker') return ['Sticker', oneLine(content.body)].filter(Boolean).join(': ')
    if (type === 'm.room.member') return content.membership === 'invite' ? 'Invited you' : ''
    if (CALLS.includes(type)) return `Called. ${NO_CALLS}`
    if (type.startsWith('m.call.')) return NO_CALLS // what follows a call, such as hanging up, also one that they were called with
    if (type !== 'm.room.message') return ''
    const {msgtype, filename} = content
    if (msgtype === 'm.key.verification.request') return 'Wants to compare emoji' // its text says that the app can't do it
    const text = hidesWords(content) ? 'Hidden words' : inLines(withoutQuote(content), content.format === 'org.matrix.custom.html')
    const kind = 'org.matrix.msc3245.voice' in content ? 'Voice message' : Object.hasOwn(KIND, msgtype) ? KIND[msgtype] : null
    if (!kind) return text
    if (kind === 'Location' || filename === undefined || hidesWords(content)) return kind // the text is only an address or a file's name, or can't be shown
    return content.body === filename || !text ? kind : `${kind}: ${text}`
  }

  /** Not what only follows a call: nobody would be notified of that if the homeserver could read it. */
  const isCounted = text => text !== NO_CALLS
  /** With one more. Several in a row from one person that have no text count as one, and keep their `ids` for `withText`. */
  const addMessage = (messages, {who, text, id}) => {
    const ids = id === undefined ? {} : {ids: [id]}
    const last = messages.at(-1)
    if (text === NO_CALLS && last?.text?.endsWith(NO_CALLS) && last.who === who) return messages
    if (!text && last && !last.text && last.who === who) return [...messages.slice(0, -1), {who, count: last.count + 1, ...(last.ids && id !== undefined && {ids: [...last.ids, id]})}]
    return [...messages, {who, ...(text ? {text, ...(!isCounted(text) && {count: 0})} : {count: 1, ...ids})}].slice(-MESSAGES)
  }
  /** With the text of message `id`, which had none so far, and `after`, how many came after it. Undefined if it isn't there any more. */
  const withText = (messages, id, text) => {
    const at = messages.findIndex(({ids}) => ids?.includes(id))
    if (at < 0) return undefined
    const {who, count, ids} = messages[at]
    const [before, behind] = [ids.slice(0, ids.indexOf(id)), ids.slice(ids.indexOf(id) + 1)]
    const rest = (some, more = 0) => (some.length + more ? [{who, count: some.length + more, ids: some}] : [])
    // Those from before there were ids came first.
    const lines = [...messages.slice(0, at), ...rest(before, count - ids.length), {who, text}, ...rest(behind), ...messages.slice(at + 1)]
    return {lines: lines.slice(-MESSAGES), after: behind.length + messages.slice(at + 1).reduce((sum, {count: together = 1}) => sum + together, 0)}
  }

  /** The last `count` of them, at least one line. */
  const newest = (messages, count) => {
    const found = []
    let left = count
    for (const {who, text, count: together = 1} of messages.toReversed()) {
      if (left <= 0 && found.length) break
      found.unshift({who, text, count: Math.min(together, Math.max(left, 1))})
      left -= together
    }
    return found
  }

  // Hebrew, Arabic and others.
  const RIGHT_TO_LEFT = /[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFC\u{10800}-\u{10FFF}\u{1E800}-\u{1EFFF}]/u
  /** Puts these parts of a line next to each other from the left, whatever they're written in. Otherwise a line that begins
   *  with such a letter has its margin at the right. */
  const fromLeft = (...parts) => (RIGHT_TO_LEFT.test(parts.join('')) ? `\u200E${parts.map(part => `\u2068${part}\u2069`).join('')}` : parts.join(''))
  /** The lines that say it all. `named` if the title doesn't already say who writes. The name stands before the
   *  first of several from one person. What isn't at the margin then belongs to them, or they could write what
   *  looks like a message of someone else. With an empty line between two if they `areApart`. */
  const write = (messages, named, areApart) => {
    let speaking = null
    const linesOf = ({who, text, count}) => {
      const said = text ? text.split('\n').map(line => line || KEPT) : [count > 1 ? `${count} new messages` : 'New message']
      const goesOn = speaking === who
      if (!goesOn) speaking = text ? who : null
      if (!named || !who) return said
      if (goesOn) return said.map(line => fromLeft(INDENT, line))
      const [first, ...rest] = said
      return [text ? fromLeft(who, ': ', first) : fromLeft(`${first} from `, who), ...rest.map(line => fromLeft(INDENT, line))]
    }
    return messages.flatMap((message, i) => [...(i && areApart ? [INDENT + KEPT] : []), ...linesOf(message)])
  }
  /** Capitals and some small letters, too: with 40 of them in a row, Android needs almost two. */
  const WIDE = /[\p{Lu}mwшщжюф—\p{Extended_Pictographic}\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\u3000-\u30FF\uFF01-\uFF60]/u
  const widthOf = text => [...text].reduce((sum, char) => sum + (WIDE.test(char) ? 2 : 1), 0)
  /** As much of a text as fits in so many rows, and how many of them are left. `before` is how wide what stands before its first line is. Null if
   *  nothing fits. */
  const fit = (text, rows, before) => {
    const lines = []
    let left = rows
    for (const line of text.split('\n')) {
      const start = lines.length ? INDENTED : before
      const needed = Math.max(1, Math.ceil((start + widthOf(line)) / PER_ROW))
      if (needed <= left) {
        lines.push(line)
        left -= needed
        continue
      }
      const chars = [...line]
      let [most, room] = [0, left * PER_ROW - start - 1]
      while (most < chars.length && room >= widthOf(chars[most])) room -= widthOf(chars[most++])
      const last = most > 0 ? beginning(chars, most) : lines.pop()
      if (last === undefined) return null
      return {text: [...lines, `${last}…${/^“[^”]*$/.test(last) ? '”' : ''}`].join('\n'), isCut: true}
    }
    return {text, left}
  }
  /** What there's room for under what's `above`: the newest whole, if it can be, and as much as possible of those before it. Empty lines go once
   *  it doesn't all fit. While they're there, messages are set apart, too, or one would seem to end in the middle. `shown` is how many messages
   *  that says something of. */
  const toBody = (all, named, above = []) => {
    const messages = all.map(one => ({...one, who: nameOf(one.who)})) // the version before this didn't cut them
    const choose = (all, areApart) => {
      const chosen = []
      let left = ROWS - above.length
      for (const one of all.toReversed()) {
        if (areApart && chosen.length) left--
        const before = named && one.who ? widthOf(one.text ? `${one.who}: ` : `${one.count} new messages from ${one.who}`) : 0
        const found = fit(one.text ?? '', left, before)
        if (!found) return {chosen}
        chosen.unshift({...one, text: found.text})
        if (found.isCut) return {chosen}
        left = found.left
      }
      return {chosen, areApart, isWhole: true}
    }
    const airy = choose(messages, messages.some(({text}) => text?.includes('\n\n')))
    const {chosen, areApart} = airy.isWhole ? airy : choose(messages.map(one => ({...one, text: one.text?.replaceAll('\n\n', '\n')})))
    return {body: [...above, ...write(chosen, named, areApart)].join('\n'), shown: chosen.reduce((sum, {count = 1}) => sum + count, 0)}
  }

  const SHORT = 80
  /** One's own message, as the last line of what people reacted with. Empty if there's nothing to say of it. */
  const quote = ({type, content}) => {
    if (type !== 'm.room.message' && type !== 'm.sticker') return ''
    const text = cut(tidy(describe(type, content)), SHORT)
    const isWords = !!text && type === 'm.room.message' && !Object.hasOwn(KIND, content.msgtype) && !hidesWords(content)
    return isWords ? `“${withoutQuotationMarks(text)}”` : text
  }

  /** An emoji, or a few words. Not a picture of somebody's own: its address says nothing. */
  const [LONGEST_EMOJI, REACTING] = [30, 5]
  const emoji = key => (typeof key === 'string' && !key.startsWith('mxc:') ? oneLine(key, LONGEST_EMOJI) : '')
  /** One line for each person, the newest last. Without the name if all are from the one whom the title names, by id: anyone can take a name. */
  const reactedWith = (reactions, titled) => [...Map.groupBy(reactions, ({id}) => id).values()].slice(-REACTING).map(all => {
    const [{who}, keys] = [all.at(-1), [...new Set(all.flatMap(({key}) => key || []))].join(' ')]
    if (!who) return 'New reaction'
    return reactions.every(({id}) => id === titled) ? ['Reacted', keys].filter(Boolean).join(' ') : fromLeft(who, [' reacted', keys].filter(Boolean).join(' '))
  }).join('\n')

  self.words = {oneLine, nameOf, describe, isCounted, addMessage, withText, newest, toBody, quote, emoji, reactedWith}
}
