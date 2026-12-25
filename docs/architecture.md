# Architecture

> **Status:** current, last checked against the code 2026-12-25.

Each layer may use only those above it in this list. ESLint enforces it (`eslint.config.js`).

| Layer | Job | May use |
|---|---|---|
| `src/matrix` | Sign-in, sync, encryption, files. Holds keys and tokens. | matrix-js-sdk |
| `src/chat` | The chat vocabulary: rooms, messages, sending. | `src/matrix` |
| `src/facets` | Combines contributions from features. | nothing |
| `src/app` | The shell: room list, timeline, composer, extension points. | `src/chat/api`, `src/facets`; the sign-in and recovery screens also use `src/matrix` |
| `src/features` | Everything that plugs in: how each kind of message looks, composer buttons. | `src/chat/api`, `src/app/context`, `src/app/extensionPoints` |

`src/app/App.tsx` is the composition root and the only file that sees all of them.

## Why features can't touch matrix-js-sdk

`src/chat/api.ts` is the vocabulary that extensions, and agents writing them, will build with. Our own features go through it too, so gaps show up now rather than when the first extension needs something. It's also the one place to put a per-room permission check later: an object that offers only one room's messages can be handed to code that shouldn't see the others.

## Extension points

A feature is a list of facet contributions. For example, giving one room its own look for text messages:

```tsx
messageRenderersFacet.of({
  id: 'big-text',
  matches: message => message.roomId === roomId && message.kind === 'm.text',
  Component: BigText,
})
```

The last match wins. A renderer that throws is replaced by the message's plain text, so one bad renderer can't take down a conversation.

`src/facets` is copied unchanged from Knowledge Medium (`src/facets`, revision `9df60da4bf`), which has the pieces step 3 needs next: compiling extensions in the browser, approving them per device, and a safe mode. Send fixes there first, then copy them back. If a second change is ever needed, publish it as a package instead.

## Security boundaries

- **Its own origin.** Browsers isolate storage by origin, so anything served from the same one could read the keys. Nothing else may be hosted beside achat, previews included.
- **Content-Security-Policy** (`public/_headers`). Scripts only from this origin; network access only to matrix.org. Supporting another homeserver means adding it there.
- **Files** are never shown with a sender-chosen type that can run script (`safeMimeType`).
- **The recovery key** is held in memory only while an unlock runs.

- **One tab at a time** (`src/matrix/soleTab.ts`). Refresh tokens work once, so two running clients would sign the device out, and both would write to one encryption store.
- **Trust labels** sit in the shell's message row, outside the replaceable renderer, so a customization can't hide that a message wasn't encrypted or its sender can't be confirmed.
- **A forced sign-out erases nothing by itself.** The server can be wrong, and the device may hold the only copy of some keys, so the person chooses. The cost: signing a lost phone out remotely doesn't wipe it.

The session token and encryption store sit in browser storage unencrypted, as in other web clients. Whoever has the unlocked device has the messages.
