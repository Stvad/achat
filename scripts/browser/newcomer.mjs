// For the recovery scenarios: people who only ever used achat, each on a device of their own.
import {devicesKnownTo, fillSignIn, inConversation, openRoom, openSettings, PASSWORD, PATIENCE, post, untilHeard} from './fixture.mjs'
import {notePageErrors} from './problems.mjs'

export const register = async (homeserver, user) => {
  const {user_id: id} = await (await post(`${homeserver}/_matrix/client/v3/register`, null, {username: user, password: PASSWORD, auth: {type: 'm.login.dummy'}})).json()
  return {user, id}
}

/** Signs in on a new device. `kept` collects what the person took out of the app: copied, put in the password manager, or saved. `prepare` gets its browser before achat
 *  is there. */
export const newDevice = async ({context, app, gate, problems}, user, prepare) => {
  const own = await context.browser().newContext({viewport: {width: 390, height: 844}, hasTouch: true, isMobile: true})
  const kept = {copied: [], managed: [], saved: [], logged: []}
  await own.exposeFunction('keepForTest', (how, text) => void kept[how].push(text))
  await own.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', {value: {writeText: async text => window.keepForTest('copied', text)}})
    navigator.canShare = () => false
    window.PasswordCredential = class { constructor(data) { this.data = data } }
    Object.defineProperty(navigator, 'credentials', {value: {store: async ({data}) => window.keepForTest('managed', JSON.stringify(data))}})
    const real = URL.createObjectURL
    URL.createObjectURL = blob => {
      if (blob.type === 'text/plain') void blob.text().then(text => window.keepForTest('saved', text))
      return real.call(URL, blob)
    }
  })
  await prepare?.(own)
  own.setDefaultTimeout(10_000 * PATIENCE)
  const page = await own.newPage()
  notePageErrors(page, problems)
  page.on('console', message => kept.logged.push(message.text()))
  await page.goto(app)
  await fillSignIn(page, gate.url, user)
  await page.locator('.shell').waitFor()
  return {page, kept, token: gate.token, close: () => own.close()}
}

/** Another achat of the person in the browser. Ends once everyone else has heard of it: an app drops what a device asks that it doesn't know yet. */
export const anotherOwnDevice = async (world, prepare) => {
  const {homeserver, gate, alice, bob, me} = world
  const ids = async () => (await (await fetch(`${homeserver}/_matrix/client/v3/devices`, {headers: {Authorization: `Bearer ${alice.getAccessToken()}`}})).json()).devices.map(({device_id: id}) => id)
  const before = await ids()
  const opened = await newDevice(world, me, prepare)
  const id = (await ids()).find(one => !before.includes(one))
  for (const [client, whose] of [[alice, 'Alice’s other app'], [bob, 'Bob’s app']]) {
    await untilHeard(client, `${whose} to hear of the new device`, async () => (await devicesKnownTo(client, alice.getUserId())).includes(id))
  }
  await untilHeard(alice, 'the first achat to hear of the new device', () => gate.toldOf(gate.tokens[0]).has(id))
  return {...opened, id}
}

const KEY = /^(\w{4} ){11}\w{4}$/
export const shownKey = async page => {
  const key = (await page.getByLabel('Recovery key', {exact: true}).innerText()).replace(/\s+/g, ' ').trim()
  if (!KEY.test(key)) throw new Error(`That is no recovery key: ${key.length} characters`)
  return key
}

/** Shows that the key was saved. */
export const confirmSaved = async (page, key) => {
  await page.getByRole('button', {name: 'I saved it'}).click()
  await page.getByLabel(/last 4 characters/).fill(key.slice(-4))
  await page.getByRole('button', {name: 'Done'}).click()
  await page.getByText('You’re all set').waitFor()
}

export const unlockWith = async (page, key) => {
  await page.getByRole('button', {name: 'Enter recovery key'}).click()
  await page.getByLabel('Recovery key or passphrase').fill(key)
  await page.getByRole('button', {name: 'Unlock'}).click()
}
/** Settings says so, and leads to the screen for the key. */
export const openRecovery = async (page, says) => {
  const settings = await openSettings(page)
  const section = settings.getByRole('region', {name: 'Recovery'})
  if (says) await section.getByText(says).waitFor()
  await section.getByRole('link').click()
  await settings.waitFor({state: 'detached'}) // it has a part of the same name
}
/** Settings says that recovery is on as soon as the backup is open. The key for reminders comes later, and the form stays until then. */
export const isUnlocked = async page => {
  await page.getByRole('button', {name: 'Unlocking…'}).waitFor({state: 'detached'})
  const settings = await openSettings(page)
  await settings.getByText('Recovery is on.').waitFor()
  await settings.getByRole('link', {name: 'Back to rooms'}).click()
}

/** The public keys and the backup that the server has for someone. */
export const keysOnServer = async (homeserver, id, token) => {
  const headers = {Authorization: `Bearer ${token}`}
  const {master_keys: masters} = await (await post(`${homeserver}/_matrix/client/v3/keys/query`, token, {device_keys: {[id]: []}})).json()
  const backup = await (await fetch(`${homeserver}/_matrix/client/v3/room_keys/version`, {headers})).json()
  const {key} = await (await fetch(`${homeserver}/_matrix/client/v3/user/${encodeURIComponent(id)}/account_data/m.secret_storage.default_key`, {headers})).json()
  return {identity: Object.keys(masters?.[id]?.keys ?? {})[0], backup: backup.version, recoveryKey: key}
}

/** Whether another app counts all of someone's devices as verified by their owner. */
export const seesAsVerified = async (client, id, deviceId) => {
  const status = await client.getCrypto().getDeviceVerificationStatus(id, deviceId)
  return !!status?.signedByOwner
}

export const isUpload = ({method, path}) => method === 'POST' && /\/keys\/device_signing\/upload/.test(path)
export const makeKey = page => page.getByRole('button', {name: 'Make my recovery key'}).click()
export const openSetUp = async page => {
  await page.getByRole('link', {name: 'Set it up'}).click()
  await page.getByRole('button', {name: 'Make my recovery key'}).waitFor()
}

/** The id of the one achat that someone has besides `but`. The gate's token can't tell: every page goes through it. */
export const ownDevice = async (homeserver, user, client, but) => {
  const {devices} = await (await fetch(`${homeserver}/_matrix/client/v3/devices`, {headers: {Authorization: `Bearer ${client.getAccessToken()}`}})).json()
  const found = devices.filter(({device_id: id, display_name: name}) => name === 'achat' && !but.includes(id))
  if (found.length !== 1) throw new Error(`${user} has ${found.length} such devices`)
  return found[0].device_id
}

/** What a page shows to compare. */
export const emojiOn = async page => {
  await page.getByRole('heading', {name: /see the same\?$|show the same\?$/}).waitFor()
  return page.locator('.emoji-to-compare li span').allInnerTexts()
}

/** Which message of a comparison a request sends from device to device, such as `mac`, if it's one. */
export const verificationStep = path => /\/sendToDevice\/m\.key\.verification\.(\w+)/.exec(path)?.[1]

export const askOtherDevices = async page => {
  await page.getByRole('link', {name: 'Use another device'}).click()
  await page.getByRole('button', {name: 'Ask my other devices'}).click()
}
export const readsHistory = async page => {
  await openRoom(page, /Secret plans/)
  await inConversation(page, 'written before achat existed').waitFor()
}

/** One that another app made, and whose key nobody here has. */
export const FOREIGN_BACKUP = {algorithm: 'm.megolm_backup.v1.curve25519-aes-sha2', auth_data: {public_key: 'hSDwCYkwp1R0i33ctD73Wg2/Og0mOBr066SpjqqbTmo', signatures: {}}}
