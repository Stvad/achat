/**
 * @name GitHub issue links
 * @description Makes a link of a number like #123: to that issue or pull request of github.com/Stvad/achat.
 */

const ADDRESS = 'https://github.com/Stvad/achat/issues/' // GitHub sends numbers of pull requests on to those

// A number after #, on its own: not in a word, an address or a decimal. GitHub counts from 1.
// What comes before is a list of what may, because an address can end in nearly anything.
const NUMBER = /(?<=^|[\s([{<>|+"'“”„‘’‚«»‹›（「、。，,;:…*_~—–-]|#\d{1,7}\/)#([1-9]\d{0,6})(?![\p{L}\p{N}_]|[.,:/#-]\d)/gu

export default ({textLinksFacet}) => textLinksFacet.of({
  id: 'github-issues',
  find: text => Array.from(text.matchAll(NUMBER), ({0: words, 1: number, index}) =>
    ({start: index, end: index + words.length, href: ADDRESS + number})),
})
