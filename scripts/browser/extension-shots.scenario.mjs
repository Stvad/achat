// Scratch, not for main: pictures of the pages about extensions, with made-up people, chats and extensions.
import {createHash} from 'node:crypto'
import {encryption, press, uploadEncrypted} from './fixture.mjs'

const hashOf = data => createHash('sha256').update(data).digest('hex')
const code = (name, about, version) => `/**
 * @name ${name}
 * @description ${about}
 */
export default ({messageExtrasFacet, React: {createElement: h}}) => messageExtrasFacet.of({
  id: '${name.toLowerCase().replaceAll(' ', '-')}/line',
  place: 'below',
  Component: ({message}) => (message.mine ? h('small', null, '${version}') : null),
})
// End`
const SEEDS = ['Seed counter', 'Counts the seeds that are mentioned in a chat.']
const TEA = ['Tea timer', 'Shows below a message how long the tea has to steep.']
const SIZES = [['phone', 390, 844], ['computer', 1280, 860]]

export const run = async ({page, context, app, alice, bob, signIn, unlock, step, shot}) => {
  await bob.setDisplayName('Ann')
  /** A made-up screen of an app, drawn here. */
  const painter = await context.newPage()
  const paint = async (title, lines, w, h, colour, caption) => {
    await painter.setViewportSize({width: w, height: h})
    await painter.setContent(`<body style="margin:0;font:600 20px system-ui;background:${colour};color:#234;padding:24px;box-sizing:border-box;height:100vh"><h1 style="font-size:28px;margin:0 0 20px">${title}</h1>${lines.map(line => `<p style="background:#fff;border-radius:16px;padding:14px;margin:0 0 12px">${line}</p>`).join('')}</body>`)
    const bytes = await painter.screenshot()
    return {file: await uploadEncrypted(bob, bytes), hash: hashOf(bytes), size: bytes.length, w, h, mimetype: 'image/png', ...(caption && {caption})}
  }
  const seeds = [
    await paint('Garden club', ['We sowed 40 carrots<br>🌱 40', 'And 12 beans<br>🌱 52 so far', 'Mira brings peas', 'Here they are: 30<br>🌱 82 so far', 'Who waters them?', 'I do, on Friday', 'Three sunflowers<br>🌱 85 so far'], 390, 844, '#dff0d8', 'How many seeds there are so far, below each message'),
    await paint('Seeds this year', ['🥕 Carrots: 40', '🫘 Beans: 12', '🫛 Peas: 30', '🌻 Sunflowers: 3', '🥬 Lettuce: 25', '🍅 Tomatoes: 8', '🫑 Peppers: 6', '🌽 Corn: 16'], 390, 844, '#fdf3d0', 'All of them together'),
    await paint('On a computer', ['🥕 40 &nbsp; 🫘 12 &nbsp; 🫛 30 &nbsp; 🌻 3 &nbsp; 🥬 25', 'Mira: I do, on Friday', 'Tom: Three sunflowers<br>🌱 85 so far', 'Ana: Nice!'], 900, 560, '#d8e8f5'),
  ]
  const tea = [await paint('Tea timer', ['Green tea<br>⏲ 2 minutes left', 'Camomile<br>⏲ 6 minutes left', 'Who wants a cup?', 'Me, please', 'Black tea<br>⏲ 3 minutes left', 'It’s ready!'], 390, 844, '#f3e0e6', 'The time that’s left')]
  await painter.close()

  const makeRoom = async name => {
    const {room_id: id} = await bob.createRoom({name, invite: [alice.getUserId()], initial_state: [encryption], power_level_content_override: {users: {[alice.getUserId()]: 100}}})
    await alice.joinRoom(id)
    return id
  }
  const [garden, party, balcony] = [await makeRoom('Garden club'), await makeRoom('Street party'), await makeRoom('Balcony')]
  const say = (words, source, pictures) => bob.sendEvent(garden, 'm.room.message', {msgtype: 'm.text', body: `${words}\n\n\`\`\`js\n${source}\n\`\`\``, format: 'org.matrix.custom.html', formatted_body: `<p>${words}</p><pre><code class="language-js">${source.replaceAll('<', '&lt;')}\n</code></pre>`, ...(pictures && {'dev.achat.extension.file': {pictures}})})
  const last = new Map()
  const put = async (room, id, source, name, pictures) => {
    const before = last.get(room + id)
    const after = before ? {after: before.version, afterId: before.eventId} : {}
    const {event_id: eventId} = await bob.sendEvent(room, 'm.room.message', {msgtype: 'm.notice', 'dev.achat.extension': {id, source, ...after, ...(pictures && {pictures})},
      body: before ? `Shared a new version of the extension “${name}” with this chat. In achat, everyone can look at it and decide whether to update.` : `Shared the extension “${name}” with this chat. In achat, everyone can look at it and decide whether to turn it on.`})
    last.set(room + id, {eventId, version: hashOf(JSON.stringify([id, source, before?.version ?? null]))})
    await bob.sendStateEvent(room, 'dev.achat.room.extension', {event: eventId}, id)
    return eventId
  }
  await page.goto(app)
  await signIn()
  await unlock()
  await say('This counts our seeds:', code(...SEEDS, '🌱 40'), seeds)
  await put(party, 'tea', code(...TEA, '⏲ 2 minutes'), TEA[0], tea)
  await put(party, 'tea', code(...TEA, '⏲ 3 minutes'), TEA[0])
  const newest = await put(party, 'tea', code(...TEA, '⏲ 4 minutes'), TEA[0], tea)
  await put(balcony, 'tea', code(...TEA, '⏲ 4 minutes'), TEA[0])

  const go = async hash => {
    await page.goto(`${app}/#/`)
    await page.waitForTimeout(1500)
    await page.goto(`${app}/#/${hash}`)
    await page.waitForTimeout(2500)
  }
  const room = (id, panel) => `room/${encodeURIComponent(id)}${panel ? `/${panel}` : ''}`
  /** One of each size and colour. What matters is in `at`, which comes to the top. */
  const all = async (name, at) => {
    for (const [size, width, height] of SIZES) {
      await page.setViewportSize({width, height})
      for (const colorScheme of ['light', 'dark']) {
        await page.emulateMedia({colorScheme})
        await page.waitForTimeout(700)
        if (at) await at().evaluate(element => element.scrollIntoView({block: 'center'})).catch(() => {})
        await page.waitForTimeout(500)
        await shot(`${name}-${size}-${colorScheme}`)
      }
    }
    await page.setViewportSize({width: 390, height: 844})
    await page.emulateMedia({colorScheme: 'light'})
  }
  /** So that the other pictures still come. */
  const part = async (name, act) => {
    try {
      await act()
      step(name)
    } catch (error) {
      await shot(`${name.replaceAll(' ', '-')}-went-wrong`)
      step(`${name}: ${String(error.message).slice(0, 600)}`)
    }
  }
  const button = name => page.getByRole('button', {name}).or(page.getByRole('link', {name})).last()
  const figure = () => page.locator('.extension-pictures').last()
  await page.setViewportSize({width: 390, height: 844})

  await part('in a message', async () => {
    await go(room(garden))
    await figure().waitFor()
    await all('1-message', figure)
  })
  await part('before turning on', async () => {
    await press(button(/^(Look at this extension|Take a look)$/))
    await page.locator('.extensions .extension-pictures').first().waitFor()
    await page.waitForTimeout(1500)
    await all('2-before')
    const yes = () => button(/^(Turn on|Add$)/)
    await all('2-before-end', yes)
    await press(yes())
    await page.waitForTimeout(2500)
    await shot('2-after')
  })
  const openLine = async () => {
    await go('screen/extensions')
    const line = page.locator('.extension-line', {hasText: 'Seed counter'})
    await line.waitFor()
    if (await line.getAttribute('aria-expanded') !== 'true') await press(line)
    await page.waitForTimeout(1500)
  }
  await part('in Your extensions', async () => {
    await openLine()
    await all('3-yours')
    await press(page.locator('.extension-pictures button').first())
    await page.waitForTimeout(1000)
    await all('3-large')
  })
  await part('an update without pictures', async () => {
    await say('Now it counts peas, too:', code(...SEEDS, '🌱 70'))
    await go(room(garden))
    await press(button(/^Update “Seed counter”|^See what changed/))
    await page.waitForTimeout(2500)
    await all('4-update')
    await press(button(/^Update/))
    await page.waitForTimeout(2500)
    await openLine()
    await page.getByText('From an earlier version').first().waitFor()
    await all('4-earlier')
  })
  await part('on a chat’s page', async () => {
    await go(room(party, 'extensions'))
    await page.locator('.extension-pictures').first().waitFor()
    await all('5-chat')
    await press(button(/^Turn on/))
    await page.waitForTimeout(2000)
    await all('5-chat-on')
  })
  await part('the versions', async () => {
    const versions = page.getByText(/^Versions$|^Earlier versions/).first()
    if (!await versions.count()) return
    await versions.scrollIntoViewIfNeeded()
    await versions.click().catch(() => {})
    await page.waitForTimeout(2000)
    await all('6-versions', () => page.locator('.versions').first())
    const older = page.locator('.versions button').nth(1)
    await press(older)
    await page.waitForTimeout(1500)
    await all('6-older', () => page.locator('.versions > li').nth(1))
  })
  await part('in the chat', async () => {
    await go(room(party))
    await page.waitForTimeout(2000)
    await all('7-chat-messages')
  })
  await part('looking at one', async () => {
    await go(`screen/extension/${encodeURIComponent(`${party} ${newest}`)}`)
    await all('8-look')
  })
  await part('an update with other chats', async () => {
    await put(party, 'tea', code(...TEA, '⏲ 5 minutes'), TEA[0])
    await go(room(balcony, 'extensions'))
    await all('9-balcony')
    const fifth = last.get(`${party}tea`).eventId
    await go(room(party, 'extensions'))
    await all('9-chat-update')
    await go(`screen/extension/${encodeURIComponent(`${party} ${fifth}`)}`)
    await all('9-look-update')
    await all('9-look-update-end', () => button(/^Update/))
    await go(room(party))
    await all('9-chat-messages')
  })
  await part('adding one of theirs', async () => {
    await go(room(party, 'extensions'))
    await press(button('Add an extension'))
    await page.waitForTimeout(2000)
    await all('11-add')
    await press(page.locator('dialog').getByRole('button', {name: 'Everyone here: “Seed counter”'}))
    await page.waitForTimeout(2000)
    await all('11-everyone')
    await page.goto(`${app}/#/`)
    await go(room(garden, 'extensions'))
    await press(button('Add an extension'))
    await page.waitForTimeout(2000)
    await all('12-add')
    await press(page.locator('dialog').getByRole('button', {name: 'Just me: “Tea timer”'}))
    await page.waitForTimeout(2500)
    await all('12-after')
  })
  await part('everything they have', async () => {
    await go('screen/extensions')
    await all('10-list')
  })
}
