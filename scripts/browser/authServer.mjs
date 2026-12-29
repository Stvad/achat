// Stands in for matrix.org's login server, matrix-authentication-service. Read there on 28 December 2026 (crates/handlers/src/oauth2):
// - token.rs, `refresh_token_grant`: a used refresh token is taken again if its successor wasn't used, nor the access token that came with
//   it. That pair is then revoked. A revoked one is never taken again. A refusal ends nothing else.
// - It reads first and writes later, in one transaction that doesn't lock what it read. So two at once can both succeed, and both pairs work.
// - introspection.rs: an access token counts as used from the first time that the homeserver asks about it.
// - Synapse (api/auth/mas.py) remembers the answer for two minutes. So a revoked token can work for a little longer, an expired one can't.
import {randomUUID} from 'node:crypto'

/** As `signInWithTokens` in keyWorker.mjs has it. */
export const CLIENT = 'client'
const refusal = {status: 401, json: {errcode: 'M_UNKNOWN_TOKEN', error: 'Token is not active', soft_logout: false}}

export const startAuthServer = ({gate, token: real}) => {
  const access = new Map()
  const refresh = new Map()
  /** Each step, for a scenario that fails. Tokens by number, in the order in which they were given out. */
  const log = []
  const names = new Map()
  const note = (what, ...tokens) => log.push(`${new Date().toISOString().slice(17, 23)} ${what} ${tokens.map(token => names.get(token) ?? '?').join(' → ')}`)
  const server = {lastsMs: 300_000, log, nameOf: token => names.get(token) ?? 'none', hold: null, holdOld: null, renewHeld: null, renewAsked: 0, waitingRenewals: 0, anyHeld: null, busyFor: null, busy: 0, askedHeld: null, asked: 0, reading: null, reads: 0, oldAsked: 0, renewals: 0, refusals: 0, loseNext: false,
    /** Which logins somebody tried that weren't good any more, by number. */
    triedInVain: new Set(),
    /** As after five minutes. */
    expireAll: () => access.forEach(one => { one.until = 0 })}
  const issue = () => {
    const [a, r] = [`access-${randomUUID()}`, `refresh-${randomUUID()}`]
    names.set(a, names.size / 2).set(r, names.get(a))
    access.set(a, {until: Date.now() + server.lastsMs, isUsed: false, isRevoked: false})
    refresh.set(r, {access: a, next: null, isRevoked: false})
    return {access_token: a, refresh_token: r, token_type: 'Bearer', expires_in: Math.ceil(server.lastsMs / 1000), scope: 'urn:matrix:client:api:*'}
  }
  const renew = async given => {
    if (given.get('client_id') !== CLIENT) return null
    const old = refresh.get(given.get('refresh_token'))
    if (!old || old.isRevoked) return null
    const next = old.next && refresh.get(old.next)
    if (next && (next.next || next.isRevoked || access.get(next.access).isUsed)) return null
    server.reads++
    await server.reading
    if (next) next.isRevoked = access.get(next.access).isRevoked = true
    const fresh = issue()
    old.next = fresh.refresh_token
    access.get(old.access).isRevoked = true
    return fresh
  }
  /** Until when Synapse goes by what it was told of a token. */
  const told = new Map()
  const isActive = (token, one) => {
    if (one.until < Date.now()) return false
    if (told.get(token) > Date.now()) return true
    if (one.isRevoked) return false
    if (!one.isUsed) note('used', token)
    one.isUsed = true
    told.set(token, Date.now() + 120_000)
    return true
  }
  const others = gate.meddle
  gate.meddle = async request => {
    const {path, body, token} = request
    if (path.includes('/auth_metadata') || path.includes('/auth_issuer')) {
      return {status: 200, json: {issuer: `${gate.url}/`, authorization_endpoint: `${gate.url}/authorize`, token_endpoint: `${gate.url}/oauth2/token`, revocation_endpoint: `${gate.url}/oauth2/revoke`,
        registration_endpoint: `${gate.url}/oauth2/register`, response_types_supported: ['code'], response_modes_supported: ['query', 'fragment'], grant_types_supported: ['authorization_code', 'refresh_token'], code_challenge_methods_supported: ['S256']}}
    }
    if (path === '/oauth2/token') {
      const given = new URLSearchParams(body)
      if (given.get('grant_type') === 'authorization_code') return {status: 200, json: issue()}
      if (server.busyFor?.(given.get('refresh_token'))) {
        server.busy++
        return {status: 502, json: {}}
      }
      if (server.renewHeld) {
        server.renewAsked++
        server.waitingRenewals++
        await server.renewHeld
        server.waitingRenewals--
      }
      const fresh = await renew(given)
      if (fresh) server.newest = fresh.refresh_token
      server[fresh ? 'renewals' : 'refusals']++
      if (fresh) note('renewed', given.get('refresh_token'), fresh.refresh_token)
      else note('REFUSED', given.get('refresh_token'))
      await server.hold
      if (server.loseNext) {
        server.loseNext = false
        return {status: 502, json: {}}
      }
      return fresh ? {status: 200, json: fresh} : {status: 400, json: {error: 'invalid_grant'}}
    }
    const mine = access.get(token)
    if (!mine) return others?.(request)
    if (server.holdOld && mine.until < Date.now()) {
      server.oldAsked++
      await server.holdOld
    }
    if (mine.until > Date.now()) await server.anyHeld // nobody hears of it, so it isn't used
    if (!isActive(token, mine)) {
      server.triedInVain.add(names.get(token))
      return refusal
    }
    if (body.includes('achat-keys')) {
      server.asked++
      await server.askedHeld
    }
    return {...await others?.(request), token: real}
  }
  return server
}
