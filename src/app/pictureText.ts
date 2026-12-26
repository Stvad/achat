const HUES = 8

/** What stands in for a picture: up to two letters of the name. */
export const initialsOf = (name: string): string => {
  const words = name.split(/[\s\-_.:]+/).flatMap(word => word.replace(/^[^\p{L}\p{N}\p{Extended_Pictographic}]+/u, '') || [])
  const [first, second] = name.startsWith('@') ? words.slice(0, 1) : words
  return [first, second].flatMap(word => (word ? [...word][0].toLocaleUpperCase() : [])).join('')
}

/** The same colour for the same room or person, on every device. */
export const hueOf = (id: string): number => {
  let hash = 0
  for (const letter of id) hash = (hash * 31 + letter.codePointAt(0)!) >>> 0
  return hash % HUES
}
