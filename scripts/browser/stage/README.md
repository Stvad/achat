# The stage

The built app with a lived-in account, to look at and click through. Ada Winter is invented, and so are her friends and everything they write. The browser reaches only this computer, so nobody can sign in to a real server from here.

```sh
pnpm build
node scripts/browser/stage.mjs my-look          # both sizes; --only phone starts sooner
```

After half a minute or so it prints an address and the folder for pictures (`STAGE_SHOTS` sets where that is). The address has a secret in it, because the stage runs whatever it's sent: use it as printed, and don't write it down anywhere public. Send it JavaScript as often as you like. The app stays as you left it:

```sh
curl -s "$ADDRESS" --data-binary @- <<'JS'
await go(phone, /Lake weekend/)
log(await shot(phone, 'lake'), await shot(phone, 'lake', 'dark'))
const dialog = await menu(phone, 'Is there a lock')
log(await dialog.innerText())
JS
```

`curl -s --data-binary stop <address>` ends it. So do 15 minutes without a request.

| In a step | |
|---|---|
| `phone`, `computer` | Playwright pages, each a device of Ada's |
| `go(page, /name/)`, `menu(page, 'words of a message')` | Open a conversation, or a message's menu, which it returns |
| `shot(page, 'label', 'light' or 'dark')` | Saves a picture and gives its path |
| `log(…)`, `return …` | What you get back |
| `ada`, `mika`, `jonas`, `priya`, `theo` | matrix-js-sdk clients. `ada` is one more device of hers |
| `rooms`, `events` | Ids: `rooms.mika`, `rooms.lake`, `events.shed` (`scripts/browser/stage/story.mjs`) |
| `send('mika', 'mika', 'words', {thread, reply, as})` | A friend writes, by the names above. Also `react`, `edit`, `remove`, `photo` |
| `phoneGate`, `computerGate` | Between a page and the server, to slow it down (`scripts/browser/fixture.mjs`) |
| `sleep(ms)`, `state`, `fixture` | `state` keeps what you put in it for the next step |

The server's clock ran through ten days while the story was told, so days and times are real ones. Ada has read everything up to yesterday at 21:00. Shortly after midnight nothing is from today yet.

To compare with another version, `--at <its checkout>` shows the one built there.
