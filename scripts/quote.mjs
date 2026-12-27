/** What somebody else wrote, for an issue, a pull request or a log: as code, in which GitHub calls nobody, links nothing and
 *  formats nothing. */
export const quote = (text, most = 140) => {
  const line = [...String(text ?? '').replace(/[\p{C}\p{Z}\s]+/gu, ' ').replaceAll('`', '’').trim()]
  return `\`${line.length > most ? `${line.slice(0, most).join('')}…` : line.join('') || '–'}\``
}
