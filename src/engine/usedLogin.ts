/** As in public/sw/login.js. What follows is the access token's hash. */
const USED = 'achat-used:'

const nameOf = async (token: string) =>
  USED + Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token))), byte => byte.toString(16).padStart(2, '0')).join('')

/**
 * Says with a lock which access token the homeserver has already taken from this engine. Only that one may the service worker use beside it.
 *
 * The first use of an access token ends the login before it for good (public/sw/login.js). So whoever uses one first has to be sure that
 * nobody still has the login before. After that, using it again changes nothing, whoever has which login. The browser takes the lock back
 * when the engine ends, however that happens.
 */
export const sayWhatIsUsed = (send: typeof fetch): typeof fetch => {
  let said: string | undefined
  let letGo = () => {}
  const say = async (token: string) => {
    said = token
    letGo()
    const {promise: held, resolve} = Promise.withResolvers<void>()
    letGo = resolve
    await navigator.locks.request(await nameOf(token), {mode: 'shared'}, () => held)
  }
  return async (input, init) => {
    const token = input instanceof Request && new URL(input.url).pathname.endsWith('/sync') ? input.headers.get('authorization')?.replace(/^Bearer /, '') : undefined
    const answer = await send(input, init)
    if (token && answer.ok && token !== said) void say(token).catch(() => {}) // then the service worker leaves the login alone
    return answer
  }
}
