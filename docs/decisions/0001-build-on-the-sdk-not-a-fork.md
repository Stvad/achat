# 1. Build on matrix-js-sdk instead of forking a client

2026-12-25. Accepted for step 1; worth revisiting before step 2 gets far.

## Choice

Write a small client on matrix-js-sdk, with every feature contributed through facets from the start.

## Alternatives

Sizes are non-test TypeScript, measured at each project's current head.

| | Lines | For | Against |
|---|---|---|---|
| **Element Web** | 283k | Complete | Too big to reshape by asking, and it's being moved to a new engine right now |
| **Sable** (rewrite) | 81k, plus a Rust core | The best mobile client of the three: Android and iOS wrappers, push, voice, tests | Svelte and Rust, so nothing from Knowledge Medium carries over; not built for runtime changes |
| **Cinny** | 96k | Same stack as ours (React, Vite, js-sdk), pleasant | No push, no voice recording, no tests; extension points would have to be cut into existing components |

All three are AGPL. Knowledge Medium's facet code is under the Elastic License, so combining them means relicensing that code.

## Why

The third step decides it. Malleability means an agent can hold the relevant code in its head, change it safely, and rely on real extension points. In a fork, those have to be retrofitted against a moving upstream.

The hard parts of a client are encryption, sync and storage, and those come from the SDK either way. What a fork would save is interface work, which is also the part we want to be our own.

## What it costs

We start without things a fork has on day one: threads, replies, emoji verification, search. Until step 2 fills them in, Element works alongside on the same account.

If step 2 drags, forking Sable is the fallback. Little would be lost: the vision, the extension model and the deployment all carry over.
