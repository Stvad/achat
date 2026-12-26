# 18. Everything in achat can be changed from inside

2026-12-26. **Proposed.** Step 1 is built, and [the architecture](../architecture.md#extension-points) says how it works. The rest is the plan, in order. The owner still has to answer three questions, marked below with (?).

[Decision 7](0007-changing-achat-by-asking.md) says who a change is for and how one travels. This one says what can be changed, and what every feature has to do for that.

## What was missing

Our features are lists of contributions to extension points, which works well for *adding*. It fell short in four ways:

1. **Changing what's there.** An extension can replace a contribution by using its id. It can't put something around one, change only its words, or switch it off.
2. **Opening a point is work.** Each needs its own guards and its own way to be read for a room. So extensions of rooms get one of 22.
3. **No React.** An extension is plain JavaScript that can't import anything, and most points want a component.
4. **The shell is closed.** A row in the room list, the header, the text box and the colours aren't contributions at all.

## One mechanism

- **A point says who may use it, where it's defined:** `room` (extensions of rooms, and personal ones), `person` (personal ones only), or `closed`, with the reason. There is no default, so whoever adds a point has to decide.
- **The guards are the same for all.** Whatever an extension contributes gets wrapped once, whatever the point: a function that throws or takes too long, and a component that breaks, leave achat as if the extension weren't there. Nothing can interrupt a function that never comes back: achat hangs, and at the next start that extension is off.
- **`change(point, id, how)`** gives an extension what's there and takes what it returns: with other words, with something around it, or `null` to switch it off. It works for every point, ours and other extensions' alike. This is Knowledge Medium's `actionTransformsFacet`, for everything instead of only for actions.
- **`useFacet` knows which room it's in.** So a new place in the app follows a room's extensions without its author thinking of it.
- **Order:** achat's own, then the room's, then yours. The later one wins.
- **Extensions get React** (`createElement` and the hooks), and what they need of `src/app`, as an argument. No JSX, still nothing to compile.

## What it's open along

| | Today, for our own features | To add |
|---|---|---|
| How a message looks, and what's with it | Yes | |
| Actions on messages and rooms, menus | Yes | |
| Commands and shortcuts | | [#189](https://github.com/Stvad/achat/pull/189) |
| Panels, screens, banners, notices, settings | Yes | |
| Text box | Controls, modes, suggestions, the plus | The box itself; changing what is about to be sent |
| Row in the room list, order of the list, header of a room | | A few named *parts* of the shell, which `change` can wrap or replace |
| Colours and sizes | | A theme: values for the variables in `styles.css`, for one room or for all |
| Something new was said | | A function that hears of each new message |
| Notifications | | Data the service worker reads, such as a room's icon or words. It can't run extensions |

Parts are a promise: changing one later breaks whoever replaced it. So few, and only on demand.

**Closed**, and nothing can replace, wrap or switch it off: signing in and out, recovery and verification, trust warnings, the page about extensions and the way there, and merging. The shell draws a message's own warning. Those in quotes and lists are drawn by features, so what shows one is closed as well, until the shell does it. Single contributions can be closed too, such as the notice that another device wants to be verified.

These limits keep honest code from doing harm by accident. They don't stop code that means harm (see "Sandbox").

## Who may do what

| | A room's | Yours | Everyone's |
|---|---|---|---|
| What it is | A file the room carries | A file your account carries | achat's own code |
| Acts | In that room, once it's open | Everywhere, or in rooms you name | Everywhere |
| Points | `room` | `room` and `person` | All |
| Gets | That room's messages and people | `ChatApi` | Everything |
| Sends messages (?) | Only when you tap or press something | The same | |
| On | When you've agreed to exactly this code, on each device. Perhaps once for all of them (?) | When you've agreed to it on one of your devices | After review, tests and an approval |

What it gets and when it may send are rules for honest code, like the closed points. Until there's a sandbox, nothing enforces them against code that means harm.

**A personal one** is kept in the account's data, encrypted with the key that the recovery key unlocks, as reminders are. The list has the hash of each one's code, which is an entry of its own, because an entry can have 64 KB. The server can't read any of it, or add code. So agreeing once counts for all your devices, and so does switching it off.

The server can hold back a change, such as switching one off, or bring back an older list. Each device remembers the number of the newest one it saw and takes nothing older. A new device can't know, so it shows what it would run and asks once. One that was never unlocked has none.

Each device also has its own copy, of the list and of the code that was agreed to. So extensions start at once, and without a connection. If the account's data is lost, can't be read any more, or was replaced by another app with something that isn't such a list, a device goes on with its copy, and the page about extensions says so and offers to save it to the account again. It never takes a missing list for "all switched off". New devices have no extensions until then.

**Moving up.** The file is the same everywhere. "Offer it to this conversation" puts it into the room, where each person is asked. "Suggest it for everyone" sends it to the group chat as a request to Claude, who makes it part of achat.

## "Change this"

You switch it on, tap something, and achat says what that is ("Reactions, under a message"). You say what should be different and for whom. It shows exactly what will be sent: your words, the names of the points under your finger, and achat's version. Never a message, a name or a picture, unless you add one. It also says who can read it: the group chat isn't encrypted, and a change for everyone becomes public with its pull request.

The smallest version uses what's there: the request goes into the group chat (?), a cloud session works on it, and the answer comes back in its thread. For "everyone" that's a pull request, as today. For "me" or "this conversation" it's an extension, with a button to look at it and turn it on.

## Sandbox

An extension can reach what achat can, keys included. Until that changes, only code by the owner's own sessions goes to other people.

A sandbox is a frame with an address of its own and no network, which gets one room's messages and answers with data. Functions that take and return data fit in there as they are: links, themes, shortcuts, hearing of new messages. Components don't: they would need a frame of their own for each place, or a way to describe an interface as data, as Slack does. So where a point can work with data, it should.

## The rule for new work

What you build is made of contributions, and somebody can change each without your help:

1. It goes in through a point. If there's none, add one and say who may use it.
2. Each contribution has an `id` that stays, and does one thing.
3. Where people have asked for it differently, or clearly will (an order, a format, a list of options), it's a contribution or a setting, not a constant deep inside. Don't add settings for the rest.
4. What it does is a function outside of the component, and in the contribution where the point has a place for one, so that something else can do it too: a shortcut, a command, another button.
5. It asks for data where data is enough. A component is for what only a component can do.

The first is to be checked by types and a test, with step 1 below. The others are for review.

If you need a point and can't add it yourself, open an issue with the label "extension point": what you want to build, and what has to be changeable there.

## Order

1. The mechanism: who may use a point, the guards, `change`, React for extensions.
2. Points that other work needs, then themes, parts, and hearing of new messages.
3. Personal extensions.
4. "Change this".

## Not taken from Knowledge Medium

- Compiling on the device. It can come when plain `createElement` gets in the way.
- Its verb facets, with separate slots for before, after and around. `change` covers these with one thing to learn. If observers become common, they get a point.
