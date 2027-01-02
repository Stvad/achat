# 20. Keys work as in Slack, and extensions can change them

> **Status:** built 2026-12-26. Asked for by the owner: Slack as the target, a number for a particular conversation, and shortcuts that extensions can add and replace. The rest is proposed here. ↑ selects a message since 2026-12-28 ([below](#-selects-the-last-message)).

⌘/ (Ctrl+/) shows all shortcuts. They're in Settings too, and beside the entries of a message's menu.

## Where it isn't as in Slack

Compared with [Slack's own list](https://slack.com/intl/en-gb/help/articles/201374536-Slack-keyboard-shortcuts-and-commands), read 2026-12-26.

| | Slack | achat | Why |
|---|---|---|---|
| ⌘1 to ⌘9 | Another workspace | The conversation in that place of the list | The owner's words. achat has no workspaces. Holding ⌘ shows the numbers, because the list is in the order of the last message. In Safari it's ⌃ (see below) |
| ↑ in an empty text box | Edits your last message. A setting makes it select the last one on the screen | Selects the last one, and ⌘↑ edits yours | The owner's words, see below |
| Q on a message | Nothing | Answers it, with a quote | Slack has no such answers. T opens a thread in both |
| Enter on a message | Nothing in the list | Opens its menu | The way to everything that has no key |
| U on a message | Unread from there on | The same, and leads back to the list | In a conversation that stays open, the next message would mark all of it as read. Not in a thread, which can't be marked |
| P on a message | Pins it | Pins it, and unpins one that's pinned | One key for both, as E edits words and the text of a photo |
| A on a message | Save | Nothing | achat has no list of saved messages. M sets a reminder |
| ⌘⇧T | Threads of all conversations | Those of the one that's open. Pressed again, it closes them | There's no list for all of them ([decision 13](0013-threads.md)) |
| ⌘⇧A | All unread messages | Nothing | There's no such view. ⌥⇧↑ and ⌥⇧↓ go through them |
| Escape | Marks as read | First closes what's over the conversation, or goes from a message to the text box. A page beside it closes only while nobody writes in the conversation, or with ⌘. from anywhere | Most of Slack's panels are beside a conversation. Here that's so only on a wide screen |
| ↑ and ↓ in the search of a conversation | Go through the suggestions | From its text box to the results and through them. Enter shows one in the conversation, and the focus stays in the results | They stay beside the conversation ([decision 13](0013-threads.md)) |
| ⌘K | Conversations, people, messages, files | Also what can be done there, such as turning notifications off | Not everything has keys, or keys that people know |
| ⌘[ and ⌘] | Back and forward | The browser's own | Every conversation has an address, so the browser does it already |
| Typing | Formats what's written | Puts the marks of Markdown around it | The text box holds plain text |

## What browsers leave to a page

Measured 2026-12-26 with real key presses on GitHub's machines, on a page that asks for all of them.

| | Doesn't reach the page |
|---|---|
| Chrome 159 on a Mac, in a tab | ⌘N |
| Chrome 159 on Linux, in a tab | Ctrl+N |
| Chrome 159, in a window of its own as an installed app has | Nothing we use |
| Safari on macOS 15 | ⌘1 to ⌘9, which go to its tabs, ⌘N, ⌘O and ⌘, |

So ⌃1 to ⌃9 do the same as ⌘1 to ⌘9, and ⌘⇧K the same as ⌘N. In Safari, Settings and the files of a conversation have no key.

Not measured: Safari with ⌥ and an arrow, or with F6, because the machine's key presses didn't arrive there at all, not even an arrow alone. Nor Firefox, Windows, achat installed from Safari, or an iPad with a keyboard.

## ↑ selects the last message

The owner asked for it on 2026-12-28: "we should change this so that up does select (and then we 'e' to edit) like in slack". Until then ↑ edited, which is Slack's default too (its list, read 2026-12-28), and selecting had ⌘↑, which nobody found. Now the two have changed places. ⌘↑ for editing is our own choice: Slack's pages name no key for it where ↑ selects. So everything that has a letter is two keys away for the last message, whoever wrote it. To edit your own after somebody has answered, it's ⌘↑, or more ↑ and then E.

- It's the last message on the screen, also for somebody who has scrolled up, and in a thread the last one there. ⇧F6 goes back to the one that was selected before, unless somebody clicked since, or selected one in a thread.
- ↓ from the last message leads back to the text box, and so does Escape from any.
- With anything in the text box, such as a text, an answer or an edit, ↑ stays the browser's own. The same where there's no message yet.

Who wants it the other way round can have it, with an extension of their own. It takes both lines, because what's for getting around goes first:

```js
shortcutKeysFacet.of({id: 'edit-last', keys: 'ArrowUp'}),
shortcutKeysFacet.of({id: 'to-messages', keys: 'Mod+ArrowUp'}),
```

## ⌘' and F2 point at something to change

Since 2026-12-28, asked for by the owner ([decision 18](0018-everything-can-be-changed.md#change-this)). They work anywhere, also with a menu or a sheet open, which stays: that's what somebody may want to point at. The same again or Escape ends it.

F2 is what Excel and Windows use for changing what's selected. On a Mac's own keyboard it's fn with F2, unless its settings say otherwise, as with F1 and F6. So the owner also wanted a key without fn, and chose ⌘' (Ctrl+'). Neither is in the lists of keys of Chrome, Edge, Safari and macOS, nor among the main keys in Firefox's source (read 2026-12-28). Not tried with real key presses in each browser. With ⌘⇧ or Ctrl+Shift, nearly each letter is taken by one of them, by Linux or by achat.

**Where ' is somewhere else,** the key left of Return does it by its place: ä on a German keyboard, ù on a French one. So does the sign itself, also with Shift, as on a German one. Checked with achat's rule against the 264 keyboard layouts of macOS 27, on 2026-12-28:

- With ⌘ held, it works on all but Turkish Q and Albanian, which have another plain letter or sign there.
- On a French one, the sign is on the 4, and ⌘4 goes to the fourth conversation. The ù does it.
- On Windows with a Hebrew keyboard, the sign is where W is, and Ctrl+W closes the tab (reasoned, not tried).

F2 works on all of them. Who wants another key can have it, with `shortcutKeysFacet.of({id: 'point-to-change', keys: '…'})` in an extension of their own.

## A letter alone works only on a message that has the focus

Someone who writes, or whose text box lost the focus without their noticing, must never delete or react to something. So a letter needs a message that was reached by keys (↑ in an empty text box, or ⇧F6, and then the arrows). Pointing at one with the mouse isn't enough. It's also what [WCAG 2.1.4](https://www.w3.org/WAI/WCAG21/Understanding/character-key-shortcuts.html) asks for, because people who control a computer by voice would set off such keys by talking. Nothing happens while an input method is composing.

Since 2026-12-28, the keys that a message's open menu shows work in there, too, also if a mouse opened it: it says which message it's for, and nobody writes meanwhile. They don't while there's a field in it, such as the search for an emoji.

The message that has the focus always has an outline, because letters act on it. `:focus-visible` isn't enough for that: after a click into the text box, Chromium and WebKit don't count ⌘ or Ctrl with a key as use of the keyboard, nor does WebKit count F6 (measured 2026-12-28).

A screen reader hears a message's row as one thing that can have the focus, with who wrote it and what.

## What's typed anywhere goes to the text box

Since 2026-12-27, wherever there's a real keyboard, as in Slack: after a click on a conversation or on a message, a letter would go nowhere. So the text box takes the focus with it, and the browser writes the letter there. ⌘V does the same. With a thread open, it's the thread's box, unless the room was used last.

Only for what nothing else has a use for: not in a field, not with a menu or anything else open over the page, not into a conversation behind a page, and not when the page beside the conversation was clicked last. While one conversation makes way for another, a letter is lost rather than written into the wrong one, for the moment that this takes. On a fast Mac, none of 50 letters a second was lost. Nor when the focus was brought to where it is by keys, because then somebody is on their way through the list, until they open one with Enter. A click on a conversation leaves the focus on it, too, and there it's meant to happen, so achat notes which of the two it was (`src/app/shortcuts/typeAnywhere.ts`). The space bar scrolls and presses buttons, and stays that way.

Opening a conversation doesn't move the focus by itself. A screen reader would lose its place in the list, and on a phone the keyboard would come up.

## A tablet with a keyboard

Since 2026-12-29. A page can't ask whether there's a keyboard, so achat goes by what was used since it was loaded (`src/app/shortcuts/keyboards.ts`):

- **⌘ or Ctrl with Enter sends** everywhere. Enter alone stays a new line where the main pointer is a finger. Whether there's a keyboard may show only in the middle of a message, and then Enter mustn't begin to send.
- **A real keyboard** is one that has ⌘, Ctrl or Alt, or writes while no field has the focus: hardly any on the screen does either. From then on, menus show their keys, the cursor goes to the text box of a thread that opens beside its conversation and to the caption of files (before that, the first letter brings it there), and emoji are offered by their names. That lasts until achat is loaded again, also if the keyboard is taken off meanwhile: a page isn't told. What's typed anywhere goes to the text box from the first letter on.
- **A mouse or a touchpad** counts until a finger is used again. Meanwhile menus show their keys, a conversation in the list has its button, and a picture its arrows. Not decided by what the browser says of itself: some phones say they had a mouse (reasoned, not measured).

Tried only with browsers that pretend to be a phone, not on an iPad.

## What an extension may do with keys

A shortcut is an action with keys, a contribution like any other, and its keys can be changed apart from what it does. An extension of a room can

- add shortcuts, which work only in that room,
- replace, change or switch off one of achat's, or a message's action, by its id,
- give one other keys, or none.

It can't touch what's for getting around (actions that are `fixed`, see [decision 18](0018-everything-can-be-changed.md)): ⌘K, the numbers, Escape, F6, the list of shortcuts and so on. Not by their ids, nor by their keys. Someone goes through ten conversations with the same keys without looking. If one of them could take ⌘K, they'd be stuck in there, or do something they didn't mean to. A room also can't take Enter, Tab, the arrows or Escape outside of a message, because no page can be used without them. Nor what people do with any text and with the browser itself, such as ⌘V, ⌘Z, ⌘R, ⌘L and ⌘W. Where a way out needs Shift, as ⌘/ does on a German keyboard, the room's keys for the same press come after it.

For the same keys, the room's go before achat's, and those that somebody chose go before those a shortcut came with. The list of shortcuts shows what came with a room under a heading of its own, so an extension can't pass for achat.

What a room's shortcut gets depends on what it's about ([the list](../architecture.md#actions)): that room's chat, and the message or what's in the text box, with ways to write there or open something. As everywhere, it can send only while it does what someone pressed the keys for, and that's a limit for honest code, not a sandbox.

**Your own keys, everywhere,** come with an extension of your own. Keys you choose with `shortcutKeysFacet` win over those a room chose for the same action, and hold for getting around too, because they're for you alone. Any action can get some, also one that has none, such as turning off the notifications of the conversation on the screen.
