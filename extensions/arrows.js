/**
 * @name Arrows
 * @description Sends → for ->, ← for <- and … for three dots. Not in code or addresses.
 */

const SIGNS = {'->': '→', '<-': '←', '...': '…'}
// What stays as it is comes first: code between marks, and addresses.
const PARTS = /```[^]*?(?:```|$)|`[^`\n]*`|https?:\/\/\S+|(?<![-<.])(?:->|<-|\.\.\.)(?![->.])/g

export default ({beforeSendingFacet}) => beforeSendingFacet.of({
  id: 'arrows',
  words: typed => typed.replace(PARTS, part => SIGNS[part] ?? part),
})
