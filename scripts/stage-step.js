const read = async (who, room, id) => (await fetch(`${homeserver.url}/_matrix/client/v3/rooms/${encodeURIComponent(rooms[room])}/receipt/m.read/${encodeURIComponent(id)}`, {method: 'POST', headers: {Authorization: `Bearer ${who.getAccessToken()}`}, body: '{}'})).status
const clients = {mika, jonas, priya, theo}
const map = await send('priya', 'lake', 'It has the old path along the shore')
log(await read(mika, 'lake', map))
const pot = await send('ada', 'lake', 'I can bring the stove and the big pot')
const both = await send('ada', 'lake', 'And the lock for the shed, if somebody takes the tents')
for (const who of ['jonas', 'priya']) log(await read(clients[who], 'lake', who === 'priya' ? pot : both))
const early = await send('ada', 'jonas', 'I’ll have the big pot, two bags and a very small guitar')
await read(jonas, 'jonas', early)
await sleep(1500)
await send('ada', 'jonas', 'the guitar can stay at home if there’s no room for it, but it would be a shame')
const thanks = await send('ada', 'priya', 'thank you for sorting out the cabin, it looks wonderful in the pictures')
await read(priya, 'priya', thanks)
await send('ada', 'books', 'I have started, slowly')
await sleep(4000)
const home = async page => { await page.evaluate(() => { location.hash = '#/' }); await sleep(700) }
for (const page of [phone, computer]) {
  if (page === phone) await home(page)
  else await go(page, /Jonas/)
  await sleep(1500)
  for (const scheme of ['light', 'dark']) await shot(page, 'list', scheme)
}
for (const [name, label] of [[/Jonas/, 'chat'], [/Lake weekend/, 'group']]) {
  await go(phone, name)
  await sleep(1500)
  for (const scheme of ['light', 'dark']) await shot(phone, label, scheme)
}
await go(computer, /Lake weekend/)
await sleep(1500)
for (const scheme of ['light', 'dark']) await shot(computer, 'group', scheme)
if (await phone.locator('.seen').count() && await phone.locator('button.seen').count()) {
  await phone.locator('button.seen').last().click()
  await sleep(700)
  for (const scheme of ['light', 'dark']) await shot(phone, 'group-who', scheme)
  await phone.keyboard.press('Escape')
  await sleep(700)
  await go(phone, /Priya/)
  await sleep(1000)
  await phone.locator('.mark-button').last().click()
  await sleep(700)
  await shot(phone, 'chat-when')
  await phone.keyboard.press('Escape')
  await sleep(700)
  await go(phone, /Jonas/)
  await sleep(1000)
  await phone.locator('.mark-button').last().click()
  await sleep(700)
  await shot(phone, 'chat-sent')
}
