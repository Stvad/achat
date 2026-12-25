# Architecture

> **Status:** current, last checked against the code 2026-12-26.

Each layer may use only those above it in this list. ESLint enforces it (`eslint.config.js`).

| Layer | Job | May use |
|---|---|---|
| `src/matrix` | Sign-in, sync, encryption, files. Holds keys and tokens. | matrix-js-sdk |
| `src/chat` | The chat vocabulary: rooms, messages, sending. | `src/matrix` |
| `src/facets` | Combines contributions from features. | nothing |
| `src/app` | The shell: room list, timeline, composer, extension points. | `src/chat/api`, `src/facets`; the sign-in and recovery screens also use `src/matrix` |
| `src/features` | Everything that plugs in: how each kind of message looks, composer buttons, notifications. | `src/chat/api`, `src/app/context`, `src/app/extensionPoints` |

`src/app/App.tsx` is the composition root and the only file that sees all of them.

## The Worker

`worker/` runs on Cloudflare beside the static files and handles only `/push/*`; everything else is served as a file, with the headers in `public/_headers`. For now it holds the notification delivery test (`docs/roadmap.md`).

- `worker/webpush.ts` encrypts and signs pushes. It knows nothing about the test, and will carry real notifications.
- `worker/deliveryTest.ts` is the test, with its tables in `worker/migrations`. A random id made by the app stands for a device. Beside it are the name its owner typed, the browser's push address, and when pushes were sent and arrived.
- `public/sw.js` shows notifications and reports arrivals. `src/features/pushTestDevice.ts` subscribes this device and checks at each start that it still is.

None of these import React, `src/matrix` or `src/chat`, so any of those can be replaced without touching push. ESLint enforces it.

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

Other extension points: controls beside the text box (`composerActionsFacet`), and items below the room list (`sidePanelItemsFacet`).

## Notifications

1. The app subscribes to Web Push and registers a pusher on the homeserver (`src/features/messagePush.ts`). The subscription travels in the pusher's own `data`.
2. For each new message, the homeserver calls the gateway (`worker/matrixPush.ts`), which encrypts the room id and unread count for the device and hands them to its push service.
3. The service worker (`public/sw.js`) shows a notification under the room's name, which the app stored on the device for this. Signing out deletes the names.

| | Learns |
|---|---|
| Homeserver | The device's push address, on top of what it already knew |
| Our gateway | The push address, room id, event id and unread count, while passing them on. It stores nothing |
| Google, Apple or Mozilla | That this device got something from achat, when, and how big. The content is encrypted |

A browser gives an app one subscription, so everything that sends notifications shares it through `src/features/pushSubscription.ts`. When the push service reports a subscription dead, the gateway tells the homeserver to forget it, and the app notices at its next start and gets a new one.

## Security boundaries

- **Its own origin.** Browsers isolate storage by origin, so anything served from the same one could read the keys. Nothing else may be hosted beside achat, previews included.
- **Content-Security-Policy** (`public/_headers`). Scripts only from this origin; network access only to matrix.org. Supporting another homeserver means adding it there.
- **Files** are never shown with a sender-chosen type that can run script (`safeMimeType`).
- **The recovery key** is held in memory only while an unlock runs.
- **One tab at a time** (`src/matrix/soleTab.ts`). Refresh tokens work once, so two running clients would sign the device out, and both would write to one encryption store.
- **The push Worker** sends only to the push services of Google, Apple and Mozilla (`parseTarget`), so it can't be used to make requests elsewhere. The delivery test takes changes only from achat's own pages. Anyone may call the Matrix gateway, as the protocol requires, but without a device's subscription that does nothing.
- **Trust labels** sit in the shell's message row, outside the replaceable renderer, so a customization can't hide that a message wasn't encrypted or its sender can't be confirmed. Messages whose keys came from the server backup get only a small shield that explains itself when tapped, because that's true of all history on a new device. It matters because a dishonest homeserver could add keys to the backup and forge old messages.
- **A forced sign-out erases nothing by itself.** The server can be wrong, and the device may hold the only copy of some keys, so the person chooses. The cost: signing a lost phone out remotely doesn't wipe it.

The session token and encryption store sit in browser storage unencrypted, as in other web clients. Whoever has the unlocked device has the messages.
