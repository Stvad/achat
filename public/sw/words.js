// What a notification says about messages: who wrote, and the text or what it is. All of it was
// written by other people. Phones show it as plain text, so line breaks and spaces are all there is
// to tell who said what: only what's written here begins at the margin, once there are several people.
{
  /** Of one message. A phone shows about ten lines in all. */
  const [LONGEST, MOST_LINES] = [300, 6]
  /** Of all. Android cuts what's longer than 1024, and that would be the newest. */
  const [MESSAGES, ALL_LINES, ALL_CHARS] = [6, 10, 900]
  const INDENT = '\u2002\u2002'
  // The words of the room list (src/chat/words.ts).
  const KIND = {'m.image': 'Photo', 'm.video': 'Video', 'm.audio': 'Audio', 'm.file': 'File', 'm.location': 'Location'}

  const NO_CALLS = 'achat can’t take calls yet'
  /** Between two people, and of Element Call under both of its names (src/chat/calls.ts). */
  const CALLS = ['m.call.invite', 'org.matrix.msc4075.rtc.notification', 'm.rtc.notification']

  /** Looks like a space, but isn't one to JavaScript. */
  const BLANK = '\\u2800\\u3164\\u115F\\u1160\\uFFA0'
  const GAPS = new RegExp(`[\\u0000-\\u001F\\u007F-\\u009F\\s${BLANK}]+`, 'g')
  const EDGES = /^[\s\p{Default_Ignorable_Code_Point}]+|\s+$/gu
  /** On one line that begins with something to see, and without what turns the direction of other text around. */
  const tidy = text => text.replace(GAPS, ' ').replace(/[\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069]/g, '').replace(EDGES, '')
  const cut = (text, most) => {
    const chars = [...text]
    return chars.length > most ? `${chars.slice(0, most).join('')}…` : text
  }
  const oneLine = text => (typeof text === 'string' ? cut(tidy(text), LONGEST) : '')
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
  /** The lines of a text as the writer made them, as many as fit. Each line of a quotation begins with a quotation
   *  mark, as it does in books, or nobody could tell where it ends. */
  const inLines = (body, isFormatted) => {
    if (typeof body !== 'string') return ''
    const lines = []
    /** Whether a block of code has begun, and if so, in a quotation or not. */
    let code = null
    let [left, isCut] = [LONGEST, false]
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
      const chars = [...tidy(isFormatted && code !== place ? withoutMarks(words) : words)]
      if (!chars.length) continue
      isCut = lines.length === MOST_LINES || chars.length > left
      if (lines.length === MOST_LINES || !left) break
      lines.push({isQuote, text: chars.slice(0, left).join('')})
      left -= Math.min(left, chars.length)
      if (isCut) break
    }
    if (isCut) lines.at(-1).text += '…'
    return lines.map(({isQuote, text}, i) =>
      (isQuote ? `“${withoutQuotationMarks(text)}${lines[i + 1]?.isQuote ? '' : '”'}` : text)).join('\n')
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
      found.unshift({who, ...(text ? {text} : {count: Math.min(together, Math.max(left, 1))})})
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
   *  looks like a message of someone else. */
  const write = (messages, named) => {
    let speaking = null
    return messages.flatMap(({who, text, count}) => {
      const said = text ? text.split('\n') : [count > 1 ? `${count} new messages` : 'New message']
      const goesOn = speaking === who
      if (!goesOn) speaking = text ? who : null
      if (!named || !who) return said
      if (goesOn) return said.map(line => fromLeft(INDENT, line))
      const [first, ...rest] = said
      return [text ? fromLeft(who, ': ', first) : fromLeft(`${first} from `, who), ...rest.map(line => fromLeft(INDENT, line))]
    })
  }
  /** The newest, as many as fit under what's `above`. */
  const toBody = (messages, named, above = []) => {
    for (let from = 0; ; from++) {
      const lines = [...above, ...write(messages.slice(from), named)]
      const body = lines.join('\n')
      if (from >= messages.length - 1 || (lines.length <= ALL_LINES && body.length <= ALL_CHARS)) return body
    }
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
  const emoji = key => (typeof key === 'string' && !key.startsWith('mxc:') ? cut(oneLine(key), LONGEST_EMOJI) : '')
  /** One line for each person, the newest last. Without the name if all are from the one whom the title names, by id: anyone can take a name. */
  const reactedWith = (reactions, titled) => [...Map.groupBy(reactions, ({id}) => id).values()].slice(-REACTING).map(all => {
    const [{who}, keys] = [all.at(-1), [...new Set(all.flatMap(({key}) => key || []))].join(' ')]
    if (!who) return 'New reaction'
    return reactions.every(({id}) => id === titled) ? ['Reacted', keys].filter(Boolean).join(' ') : fromLeft(who, [' reacted', keys].filter(Boolean).join(' '))
  }).join('\n')

  self.words = {oneLine, describe, isCounted, addMessage, withText, newest, toBody, quote, emoji, reactedWith}
}
