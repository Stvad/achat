// Whether a key counts that isn't the sender's own (docs/decisions/0031-keys-of-ones-own-bridge.md). A bridge brings chats from elsewhere. Its bot
// encrypts with its own device what the people there write, and they have no keys. Each condition has to hold, by what this device knows. What
// can't be checked doesn't hold.
//
// `bridge` is what achat has left for the room: {bot, key, isOfTwo}. Only if this person has named the bot's server as their own, has confirmed
// that this account with this `key` is their bridge's bot, and it's the bot that says of this room where it's from.
{
  const unpacked = value => JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(value.replaceAll('-', '+').replaceAll('_', '/')), char => char.charCodeAt(0))))
  const answer = request => new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
  const serverOf = id => (typeof id === 'string' && id.startsWith('@') && id.includes(':') ? id.slice(id.indexOf(':') + 1) : null)
  const isText = value => typeof value === 'string' && value !== ''

  /** The engine's stores that `speaksFor` looks into. */
  const STORES = ['identities', 'devices', 'tracked_users']
  /** Undefined if this bot may speak for `sender`. Otherwise the reason not to, for public/sw/texts.js. `person` is the other one in a chat of
   *  two. `storeOf` gives the engine's stores in which the key is, or would be. */
  const refusal = async ({bridge, person, owner, sender}, storeOf) => {
    const {bot, key, isOfTwo} = bridge ?? {}
    if (serverOf(owner) === null || serverOf(sender) !== serverOf(owner)) return 'not theirs'
    if (!isText(bot) || !isText(key) || owner !== bot) return 'same server'
    if (isOfTwo !== false && (!isText(person) || sender !== person)) return 'not the friend'
    const [identity, own, tracked, devices] = await Promise.all([
      answer(storeOf('identities').get(bot)), answer(storeOf('identities').get(sender)), answer(storeOf('tracked_users').get(sender)),
      answer(storeOf('devices').getAllKeys(IDBKeyRange.bound(`${sender}\u001D`, `${sender}\u001E`))),
    ])
    const keys = Object.values((identity && unpacked(identity).Other?.master_key?.keys) ?? {})
    if (keys.length !== 1 || keys[0] !== key) return 'bridge changed'
    // Who has keys can encrypt for themselves. False once the engine has asked the server, and nothing has changed since.
    if (own || devices.length || tracked !== false) return 'has own keys'
  }

  self.bridged = {STORES, refusal}
}
