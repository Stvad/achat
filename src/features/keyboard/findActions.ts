interface Findable {
  label: string
  action: {searchWords?: string; destructive?: boolean}
}
const MOST = 6
const wordsIn = (text: string) => text.toLowerCase().match(/[\p{L}\p{N}’']+/gu) ?? []

/** Those with a word that begins with each word of `query`. What can't be undone comes last. */
export const findActions = <One extends Findable>(offered: readonly One[], query: string): readonly One[] => {
  const wanted = wordsIn(query)
  if (!wanted.length) return []
  const startsWith = ({label}: One) => label.toLowerCase().startsWith(query.trim().toLowerCase())
  return offered
    .filter(({label, action: {searchWords = ''}}) => {
      const its = wordsIn(`${label} ${searchWords}`)
      return wanted.every(word => its.some(one => one.startsWith(word)))
    })
    .toSorted((a, b) => Number(!!a.action.destructive) - Number(!!b.action.destructive) || Number(startsWith(b)) - Number(startsWith(a)))
    .slice(0, MOST)
}
