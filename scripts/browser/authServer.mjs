// For the trial of issue #24: stands in for matrix.org's login server, by the rules of its refresh token grant (read in
// matrix-authentication-service, crates/handlers/src/oauth2/token.rs, on 28 December 2026). A used refresh token is taken again
// as long as nobody has used what it was exchanged for.
import {randomUUID} from 'node:crypto'

const refusal = {status: 401, json: {errcode: 'M_UNKNOWN_TOKEN', error: 'Token is not active', soft_logout: false}}

export const startAuthServer = ({gate, token: real}) => {
  const access = new Map()
  const refresh = new Map()
  const log = []
  const server = {lastsMs: 300_000, log, hold: null, holdOld: null, slowMs: 0, renewHeld: null, renewAsked: 0, peekHeld: null, peeks: 0, oldAsked: 0, renewals: 0, refusals: 0, loseNext: false,
    expireAll: () => access.forEach(one => { one.until = 0 })}
  const issue = () => {
    const [a, r] = [`access-${randomUUID()}`, `refresh-${randomUUID()}`]
    access.set(a, {until: Date.now() + server.lastsMs, isUsed: false, isRevoked: false})
    refresh.set(r, {access: a, next: null, isRevoked: false})
    return {access_token: a, refresh_token: r, token_type: 'Bearer', expires_in: Math.ceil(server.lastsMs / 1000), scope: 'urn:matrix:client:api:*'}
  }
  const renew = given => {
    const old = refresh.get(given)
    if (!old || old.isRevoked) return null
    if (old.next) {
      const next = refresh.get(old.next)
      if (next.next || next.isRevoked || access.get(next.access).isUsed) return null
      next.isRevoked = access.get(next.access).isRevoked = true
    }
    const fresh = issue()
    old.next = fresh.refresh_token
    access.get(old.access).isRevoked = true
    return fresh
  }
  const others = gate.meddle
  gate.meddle = async request => {
    const {path, body, token} = request
    if (server.slowMs) await new Promise(resolve => setTimeout(resolve, server.slowMs))
    if (path.includes('/auth_metadata') || path.includes('/auth_issuer')) {
      return {status: 200, json: {issuer: `${gate.url}/`, authorization_endpoint: `${gate.url}/authorize`, token_endpoint: `${gate.url}/oauth2/token`, revocation_endpoint: `${gate.url}/oauth2/revoke`,
        registration_endpoint: `${gate.url}/oauth2/register`, response_types_supported: ['code'], response_modes_supported: ['query', 'fragment'], grant_types_supported: ['authorization_code', 'refresh_token'], code_challenge_methods_supported: ['S256']}}
    }
    if (path === '/oauth2/token') {
      const given = new URLSearchParams(body)
      if (given.get('grant_type') === 'authorization_code') return {status: 200, json: issue()}
      if (server.renewHeld) {
        server.renewAsked++
        await server.renewHeld
      }
      const fresh = renew(given.get('refresh_token'))
      server[fresh ? 'renewals' : 'refusals']++
      log.push(fresh ? 'renewed' : 'REFUSED')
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
    if (mine.isRevoked || mine.until < Date.now()) return refusal
    mine.isUsed = true
    if (body.includes('achat-peek')) {
      server.peeks++
      await server.peekHeld
    }
    return {...await others?.(request), token: real}
  }
  return server
}
