// What a notification says about messages: who wrote, and the text or what it is. All of it was
// written by other people.
{
  const [LONGEST, LINES] = [300, 4]
  // The words of the room list (src/chat/rooms.ts).
  const KIND = {'m.image': 'Photo', 'm.video': 'Video', 'm.audio': 'Audio', 'm.file': 'File', 'm.location': 'Location'}

  /** On one line, or a text could look like a message of someone else. */
  const oneLine = text => {
    if (typeof text !== 'string') return ''
    // eslint-disable-next-line no-control-regex
    const line = text.replace(/[\u0000-\u001F\u007F-\u009F\u2028\u2029\s]+/g, ' ').replace(/[\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069]/g, '').trim()
    const chars = [...line]
    return chars.length > LONGEST ? `${chars.slice(0, LONGEST).join('')}…` : line
  }

  /** Older apps put the message that a reply answers before it, as quoted lines. */
  const withoutQuote = ({body, 'm.relates_to': relation}) =>
    typeof body === 'string' && relation?.['m.in_reply_to'] ? body.replace(/^(> .*(\n|$))+\n?/, '') : body

  /** Empty if there's nothing to say but that a message came. */
  const describe = (type, content) => {
    if (typeof content !== 'object' || content === null) return ''
    if (type === 'm.sticker') return ['Sticker', oneLine(content.body)].filter(Boolean).join(': ')
    if (type === 'm.room.member') return content.membership === 'invite' ? 'Invited you' : ''
    if (type !== 'm.room.message') return ''
    const {msgtype, filename} = content
    if (msgtype === 'm.key.verification.request') return 'Wants to compare emoji' // its text says that the app can't do it
    const text = oneLine(withoutQuote(content))
    const kind = 'org.matrix.msc3245.voice' in content ? 'Voice message' : Object.hasOwn(KIND, msgtype) ? KIND[msgtype] : null
    if (!kind) return text
    if (kind === 'Location' || filename === undefined) return kind // the text is only an address or a file's name
    return content.body === filename || !text ? kind : `${kind}: ${text}`
  }

  /** With one more line. Messages in a row from one person that have no text share a line, which counts them. */
  const addLine = (lines, {who, text}) => {
    const last = lines.at(-1)
    if (!text && last && !last.text && last.who === who) return [...lines.slice(0, -1), {who, count: last.count + 1}]
    return [...lines, {who, ...(text ? {text} : {count: 1})}].slice(-LINES)
  }

  /** `named` if the title doesn't already say who writes. */
  const toBody = (lines, named) => lines.map(({who, text, count}) => {
    const by = named && who
    if (text) return by ? `${who}: ${text}` : text
    return `${count > 1 ? `${count} new messages` : 'New message'}${by ? ` from ${who}` : ''}`
  }).join('\n')

  self.words = {oneLine, describe, addLine, toBody}
}
