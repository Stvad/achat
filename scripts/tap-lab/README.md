# What does a tap on a notification do on an iPad?

A small app of its own for [#747](https://github.com/Stvad/achat/issues/747). It knows nothing of achat, needs no account, and sends itself eight notifications that lead somewhere in different ways (`steps.mjs`). Each event in the page and in its service worker goes to the computer that serves it, and nowhere else. The simulator is no help: it has no push service.

## Before (on the Mac)

1. The device needs an https address for the page. With Tailscale on both, nobody else can reach it: `tailscale serve --bg 5290`, which prints the address. The first time, the name of the computer in that address gets into the public lists of certificates.
2. `node scripts/tap-lab/server.mjs --into <folder outside of the repository> --origin https://<that address>`
3. With the iPad on a cable, what the system itself says about web apps, for as long as the test runs: `idevicesyslog -p 'Web|webpushd' -o <folder>/system.log`. "Web" is the system's program for apps from the home screen, so achat's own are in there, too, with addresses and names left out by the system. Delete it afterwards.

## On the iPad (about eight minutes, three of them waiting)

1. Connect the iPad to the Mac with a cable, unlock it, and tap "Trust" if it asks.
2. Turn Tailscale on.
3. Open the address in Safari. Share → Add to Home Screen → Add.
4. Open "Tap test" (the orange icon) from the home screen, and tap "Allow notifications".
5. Do what it says, eight times: Start, leave the app, tap the notification when it comes. Twice it asks which picture the notification had. If none comes within a minute, open the app and tap "No notification came".
6. Afterwards: remove the app like any other.

And from achat and the system, to read out: Settings → General → About → iPadOS version. In achat: Settings → "Last messages announced here", the line that begins "What shows notifications here is from…".

## Afterwards (on the Mac)

`tailscale serve reset`, stop the server and `idevicesyslog`, and delete the folder. `grep -E 'outcome|picture' <folder>/log.jsonl` has the eight results, and what was seen of the two pictures.

## What it would mean

| Result | Then |
|---|---|
| `hash` in the background: the address was opened | What achat does works on this iPadOS. The taps that led nowhere came from an older service worker, or from another state: compare the other `hash` steps. |
| `hash` leads nowhere, `path` is opened | The system doesn't take an address that differs only after the `#`. achat's notifications get a path of their own, which leads on. |
| `hash` and `path` lead nowhere, `click`: the worker told the page | `navigate` is what's broken. Without it, the tap reaches the service worker on this version, and achat uses that again. |
| Only `declarative` is opened | The address has to come with the push itself. Our Worker would send it, and the service worker would only put in the text. |
| All lead nowhere in the background, but not when closed | The page can only find out by itself which notification has gone, and ask. No jump by time. |
| `hash` works the first time and not after a tap (step 6), or only fails after sleeping (step 8) | It depends on how the app was opened or how long it slept, as some people report. Then look what the system log says at that moment. |

**The pictures.** Two notifications have one of their own, a white cross on blue: one is shown by the service worker (`click`), one by the system itself (`declarative`). By WebKit's bugs 280162 and 280160, iPhones and iPads show the app's icon instead, here plain orange. If the cross could be seen, achat's pictures of chats are worth keeping there. If not, achat needn't get them on these devices.

In `log.jsonl`, the lines `shown` of the worker also tell whether a push runs in a second set of processes: `locks` is 0 and `windows` empty although the app was in the background, and later in `back`, `shown` has the number and `inCache` an old one or none.

In `system.log`, look for "Requesting navigation to it now": there WebKit has handed the address on.
