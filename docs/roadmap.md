# Where achat is going

> **Status:** current, 2026-12-26. Only the direction and its reasons. What's left to do, what's being built and what hasn't been tried is in the [issues](https://github.com/Stvad/achat/issues). A new feature doesn't change this file.

## 1. A client we can install

A web app on matrix.org that a few friends put on their phones: sign in, encrypted rooms with their history, messages, media, notifications. Built. Real use on real phones decides whether it holds.

Notifications are the open risk. iPhones are reported to stop delivering them to web apps without a word, and nothing measures that: friends have to notice. If it happens, the same app goes into a native wrapper.

## 2. A client good enough to switch to

Whatever keeps someone from closing Element for good. The engine does nearly all of it, so it's mostly interface. Calls only if someone misses them.

What has to be there before friends join is in [one issue](https://github.com/Stvad/achat/issues/56), and so is the choice of a homeserver: accounts can't move between servers, and a server's name can never change.

## 3. Changing it from inside

The reason for the rest ([vision](vision.md)). Two loops, because they have different costs:

- **Changes to the app itself** go through a pull request, an approval and a deploy. Asked for in the group chat ([how](asking-claude.md)).
- **Extensions** change your app or one room. Claude writes a small module against the chat API, your device compiles it, you approve it, and it runs. No deploy. Knowledge Medium already works this way, and its facet runtime is what achat is built on.

What Claude gets to see, who may approve what, how far an extension is trusted and how it travels: [decision 7](decisions/0007-changing-achat-by-asking.md).
