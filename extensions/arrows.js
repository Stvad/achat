/**
 * @name Arrows
 * @description Sends → for ->, ← for <- and … for three dots. Not in what's marked as code, or in addresses.
 */

const SIGNS = {'->': '→', '<-': '←', '...': '…'}
// What stays as it is comes first: code between marks, and addresses.
const PARTS = /(`{3,})[^]*?(?:\1|$)|(`{1,2})(?!`)[^\n]*?[^`\n]\2(?!`)|(?:https?:\/\/|www\.)\S+|(?<![-<.])(?:->|<-|\.\.\.)(?![->.])/gi

export default ({beforeSendingFacet}) => beforeSendingFacet.of({
  id: 'arrows',
  words: typed => typed.replace(PARTS, part => SIGNS[part] ?? part),
})
