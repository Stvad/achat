# Writing an extension

An extension is one plain JavaScript file that changes achat for one person, or in one conversation. [The architecture](architecture.md#extensions-that-a-room-carries) says how it gets there and what happens when it fails. This is for writing one.

```js
/**
 * @name Short name
 * @description One sentence on what it does, for whoever decides about turning it on.
 */
export default ({messageExtrasFacet, actionsFacet, change, React: {createElement: h}}) => [
  messageExtrasFacet.of({id: 'short-name/what', place: 'below', Component: ({message}) => h('small', null, message.body.length)}),
  actionsFacet.of({about: 'message', id: 'short-name/wave', label: 'Wave', run: ({message, chat}) => chat.sendText(message.roomId, {body: '👋'})}),
  change(actionsFacet, 'forward', action => ({...action, label: 'Pass on'})),
]
```

`extensions/example.js` shows each way, `cheers.js` a number that everybody in the conversation shares, `shortcuts.js` keys, `github-issues.js` links, `evening.js` colours, `arrows.js` words that are changed before they're sent, and `quiet-groups.js` notifications.

1. **Find the point.** They're all in `src/app/extensionPoints.ts`, with what each part has to be. `'room'` behind a point's name means that extensions of conversations and personal ones can use it, `'person'` only personal ones.
2. **For an action, say what it's `about`:** that decides what its functions get and who may use it ([the table](architecture.md#actions)). With `after: 'copy'` or `before: 'copy'` it stands right there in the menu.
3. **To change or hide something that's there, find its id:** search `src/features` for the class or the words, up to the `….of({id: …})` that it comes from. `change(point, id, original => …)` gives you the original. An action's `label` comes as a function: call `label(at)`, or write `` `${label}` `` where the words are always the same. It isn't text, so `label.toUpperCase()` and `label === '…'` don't work. Return what should be there instead, or `null` for nothing. Keys that an extension of a conversation can't take, such as Escape, go on doing what they did before, also if you change what the action does. What says `fixed` can't be changed.
4. **No JSX and no imports.** It gets `React`, `change`, `useChatData`, `panelHref` and the points, and nothing else. Hooks work only inside components.
5. **Begin your own ids with the extension's name,** or two extensions can take each other's place.
6. **Use achat's classes and colours** (`var(--accent)`, `var(--quiet)`), so that it fits light and dark. An extension has no stylesheet of its own: use `style`. A theme (`themesFacet`) brings plain colours. Warnings and other small signs aren't among them: achat picks theirs, so that they can be read on the theme's backgrounds, and they need no patch or gradient behind them. `var(--error)` is that red, made for what's behind it in achat, so use it for text there, not on a background of your own.
7. **It can send or change something only when the person asked:** in an action, or in `onClick` and key presses, and until the promise that returns is done, for a minute at most. What has begun by then can finish. Not in `onSubmit`, `onChange` or `onInput`, so put it into the button's `onClick`. The one exception is `newMessagesFacet`: with `answer(text)` it can answer a message that has just arrived, if the person allowed that. `arrival.trustIssue` says when it isn't certain who wrote it. Such a message can't be answered.
8. **It can change nothing that it gets from the chat,** and gets files and pictures only for messages, rooms and people that the chat gave it. A copy doesn't count.
9. **What's in a message was written by somebody else.** Never use it as HTML or as an address without checking it.
10. **Keep it short and plain.** The person sees all of the code before turning it on.
11. **To send one in a message,** put it in a block of code with `// End` as its last line, and indent with spaces. achat then shows a button under the message. Without that line it doesn't, because a message can be cut off on its way, and not if a message has several, because then nobody can tell which one is meant.
12. **A new version of one keeps its `@name`,** and all of the code is in the message again. Under it, achat then offers to update the one that the person has, and shows what changed. So leave alone what doesn't have to change, also its order.
13. **What goes on, such as a timer, belongs into an effect of a component or into `backgroundFacet`,** which end with the extension. What's started anywhere else goes on beside the next version until achat is opened again.
14. **What everybody should share, such as a count or a vote, goes into `chat.values`:** `chat.values.of(roomId, 'short-name/count')` has a value for each person, as `{personId, value}`, or null while it isn't known. `chat.values.put(roomId, 'short-name/count', 3)` sets that of whoever uses it, only when they asked (7). So a shared count is the sum of everybody's own, as in `cheers.js`, and nothing is lost when two people press at once. A value is a number, true, false or a text of at most 1000 characters. Anybody could have put anything there, so check it before use. It notifies nobody and shows as no message. Names that begin with `dev.achat.` are achat's own.

An extension of a conversation gets only that conversation of the chat (`src/chat/oneRoom.ts`). A personal one gets what `ACCESS` in there lists of `ChatApi` (`src/chat/api.ts`). If the person has it on for only some conversations, it gets only those, and what's about all of them, such as `chat.people.known` and `chat.spaces`, refuses.

If there's no point for what you need, open an issue with the label "extension point".
