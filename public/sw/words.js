// What a notification says about messages: who wrote, and the text or what it is. All of it was
// written by other people. Phones show it as plain text, so line breaks and spaces are all there is
// to tell who said what: only what's written here begins at the margin, once there are several people.
{
  /** Of one message. A phone shows about ten lines in all. */
  const [LONGEST, MOST_LINES] = [300, 6]
  const [MESSAGES, ALL_LINES] = [6, 10]
  const INDENT = '\u2002\u2002'
  // The words of the room list (src/chat/rooms.ts).
  const KIND = {'m.image': 'Photo', 'm.video': 'Video', 'm.audio': 'Audio', 'm.file': 'File', 'm.location': 'Location'}

  /** On one line, and without what turns the direction of other text around. */
  // eslint-disable-next-line no-control-regex
  const tidy = text => text.replace(/[\u0000-\u001F\u007F-\u009F\u2028\u2029\s]+/g, ' ').replace(/[\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069]/g, '').trim()
  const oneLine = text => {
    if (typeof text !== 'string') return ''
    const chars = [...tidy(text)]
    return chars.length > LONGEST ? `${chars.slice(0, LONGEST).join('')}…` : chars.join('')
  }

  /** Older apps put the message that a reply answers before it, as quoted lines. */
  const withoutQuote = ({body, 'm.relates_to': relation}) =>
    typeof body === 'string' && relation?.['m.in_reply_to'] ? body.replace(/^(> .*(\n|$))+\n?/, '') : body

  // As in shared/markdown.ts: marks count only around words, so 2*3*4 and snake_case_names stay as they are.
  const MARKS = ['\\*\\*\\*', '\\*\\*', '__', '~~', '\\*', '_']
    .map(mark => new RegExp(`(?<![\\p{L}\\p{N}${mark}\\\\])${mark}(?=[^\\s${mark}])(.{1,${LONGEST}}?)(?<=[^\\s])${mark}(?![\\p{L}\\p{N}${mark}])`, 'gsu'))
  /** The words of one line of Markdown. */
  const withoutMarks = line => {
    const whole = [] // code and addresses, which have such marks of their own
    const keep = text => `\uE000${whole.push(text) - 1}\uE001`
    const text = line.replace(/[\uE000\uE001]/g, '').replace(/(`+)([^`]+)\1/g, (_, marks, code) => keep(code))
      .replace(/\[([^[\]]+)\]\(https?:\/\/(?:[^\s()]|\([^\s()]*\))+\)/g, '$1').replace(/https?:\/\/\S+/g, keep)
      .replace(/^\s{0,3}#{1,6}\s+/, '').replace(/^(\s*)[-*+]\s+/, '$1• ')
    return MARKS.reduce((words, mark) => words.replace(mark, '$1'), text).replace(/\uE000(\d+)\uE001/g, (_, at) => whole[at])
  }
  /** Around a block of code, or between the head of a table and the rest, or across the page. */
  const IS_ONLY_MARKS = /^\s*(`{3,}[\w+#-]*|[-|: ]*-{3,}[-|: ]*)\s*$/

  /** The lines of a text as the writer made them, as many as fit. What's quoted stands in quotation marks,
   *  which nothing in it can end. */
  const inLines = (body, isFormatted) => {
    if (typeof body !== 'string') return ''
    const quoted = isFormatted ? /^\s*(│|>) ?/ : /^│ ?/ // the first is how our Claude marks what others say
    const lines = []
    let [left, isCut] = [LONGEST, false]
    for (const line of body.slice(0, 20 * LONGEST).split(/\r\n?|[\n\v\f\u0085\u2028\u2029]/)) {
      const isQuote = quoted.test(line)
      const words = isQuote ? line.replace(quoted, '') : line
      const chars = [...tidy(!isFormatted ? words : IS_ONLY_MARKS.test(words) ? '' : withoutMarks(words))]
      if (!chars.length) continue
      isCut = lines.length === MOST_LINES || chars.length > left
      if (lines.length === MOST_LINES || !left) break
      lines.push({isQuote, text: chars.slice(0, left).join('')})
      left -= Math.min(left, chars.length)
      if (isCut) break
    }
    if (isCut) lines.at(-1).text += '…'
    return lines.map(({isQuote, text}, i) => {
      if (!isQuote) return text
      const inside = text.replace(/[“”„‟«»]/g, mark => ('”‟»'.includes(mark) ? '’' : '‘'))
      return `${lines[i - 1]?.isQuote ? '' : '“'}${inside}${lines[i + 1]?.isQuote ? '' : '”'}`
    }).join('\n')
  }

  /** Empty if there's nothing to say but that a message came. */
  const describe = (type, content) => {
    if (typeof content !== 'object' || content === null) return ''
    if (type === 'm.sticker') return ['Sticker', oneLine(content.body)].filter(Boolean).join(': ')
    if (type === 'm.room.member') return content.membership === 'invite' ? 'Invited you' : ''
    if (type !== 'm.room.message') return ''
    const {msgtype, filename} = content
    const text = inLines(withoutQuote(content), content.format === 'org.matrix.custom.html')
    const kind = 'org.matrix.msc3245.voice' in content ? 'Voice message' : Object.hasOwn(KIND, msgtype) ? KIND[msgtype] : null
    if (!kind) return text
    if (kind === 'Location' || filename === undefined) return kind // the text is only an address or a file's name
    return content.body === filename || !text ? kind : `${kind}: ${text}`
  }

  /** With one more message. Several in a row from one person that have no text count as one line. */
  const addLine = (lines, {who, text}) => {
    const last = lines.at(-1)
    if (!text && last && !last.text && last.who === who) return [...lines.slice(0, -1), {who, count: last.count + 1}]
    return [...lines, {who, ...(text ? {text} : {count: 1})}].slice(-MESSAGES)
  }

  /** `named` if the title doesn't already say who writes. The name stands before the first of several from one person.
   *  What isn't at the margin then belongs to them, or they could write what looks like a message of someone else. */
  const write = (lines, named) => {
    let speaking = null
    return lines.flatMap(({who, text, count}) => {
      const by = named && who
      const goesOn = by && speaking === who
      const said = text ? text.split('\n') : [`${count > 1 ? `${count} new messages` : 'New message'}${by && !goesOn ? ` from ${who}` : ''}`]
      speaking = text ? who : goesOn ? speaking : null
      if (!by) return said
      return said.map((line, i) => (i || goesOn ? INDENT + line : text ? `${who}: ${line}` : line))
    })
  }
  /** The newest, as many as fit. */
  const toBody = (lines, named) => {
    let from = 0
    while (from < lines.length - 1 && write(lines.slice(from), named).length > ALL_LINES) from++
    return write(lines.slice(from), named).join('\n')
  }

  self.words = {oneLine, describe, addLine, toBody}
}
