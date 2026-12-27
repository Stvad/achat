/**
 * @name Example of shortcuts
 * @description Adds a shortcut that says “on my way”, one that quotes a message, and puts bold on other keys.
 */

// `Mod` is ⌘ on a Mac and Ctrl elsewhere. docs/architecture.md has the rest.
export default ({actionsFacet, shortcutKeysFacet}) => [
  actionsFacet.of({
    about: 'openRoom', id: 'example/on-my-way', label: 'Say “on my way”', keys: 'Mod+Shift+O',
    run: ({chat, roomId}) => chat.sendText(roomId, {body: 'on my way'}),
  }),
  // A letter alone works only on a message that has the focus.
  actionsFacet.of({
    about: 'message', notIn: ['menu'], id: 'example/quote', label: 'Quote it in the text box', keys: 'w',
    run: ({message, write}) => write(`> ${message.body.split('\n').join('\n> ')}\n\n`),
  }),
  shortcutKeysFacet.of({id: 'bold', keys: ['Mod+B', 'Mod+Shift+B']}),
]
