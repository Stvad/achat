// @vitest-environment node
import {describe, expect, it, vi} from 'vitest'
import {createPhone, decrypt, fromBase64Url, readVapid, toBase64Url} from './decrypt.testing'
import {createVapidKey, encrypt, parseTarget, sendPush, vapidPublicKey} from './webpush'

const bytes = (value: string) => new TextEncoder().encode(value)
const APPLE = 'https://web.push.apple.com/abc'

describe('encrypt', () => {
  it('reproduces the example in RFC 8291, Appendix A', async () => {
    const senderPublic = 'BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8'
    const point = fromBase64Url(senderPublic)
    const curve = {name: 'ECDH', namedCurve: 'P-256'}
    const sender = {
      publicKey: await crypto.subtle.importKey('raw', point, curve, true, []),
      privateKey: await crypto.subtle.importKey('jwk', {
        kty: 'EC', crv: 'P-256', d: 'yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw',
        x: toBase64Url(point.slice(1, 33)), y: toBase64Url(point.slice(33)),
      }, curve, false, ['deriveBits']),
    }
    const body = await encrypt(bytes('When I grow up, I want to be a watermelon'), {
      p256dh: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4',
      auth: 'BTBZMqHH6r4Tts7J_aSIgg',
    }, {salt: fromBase64Url('DGv6ra1nlYgDCS1FRnbzlw'), sender})
    expect(toBase64Url(body.slice(0, 86))).toBe(
      'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8')
    expect(toBase64Url(body.slice(86))).toBe('8pfeW0KbunFT06SuDKoJH9Ql87S1QUrdirN6GcG7sFz1y1sqLgVi1VhjVkHsUoEsbI_0LpXMuGvnzQ')
  })

  it('can be read by the phone it was sent to, and only by that phone', async () => {
    const phone = await createPhone()
    const body = await encrypt(bytes('grüße 👋'), phone.keys)
    expect(await decrypt(body, phone)).toBe('grüße 👋')
    await expect(decrypt(body, await createPhone())).rejects.toThrow()
  })

  it('uses a new salt and sender key each time', async () => {
    const phone = await createPhone()
    const [a, b] = await Promise.all([encrypt(bytes('same'), phone.keys), encrypt(bytes('same'), phone.keys)])
    expect(toBase64Url(a.slice(0, 16))).not.toBe(toBase64Url(b.slice(0, 16)))
    expect(toBase64Url(a.slice(21, 86))).not.toBe(toBase64Url(b.slice(21, 86)))
  })

  it('fills the 4096 bytes push services accept, and refuses more', async () => {
    const phone = await createPhone()
    expect((await encrypt(new Uint8Array(3993), phone.keys)).length).toBe(4096)
    await expect(encrypt(new Uint8Array(3994), phone.keys)).rejects.toThrow(/too long/)
  })
})

describe('parseTarget', () => {
  it.each([
    'https://fcm.googleapis.com/fcm/send/abc', APPLE, 'https://updates.push.services.mozilla.com/wpush/v2/abc',
  ])('accepts %s', async endpoint => {
    const {keys} = await createPhone()
    expect(await parseTarget({endpoint, expirationTime: null, keys})).toEqual({endpoint, keys})
  })

  it.each([
    'http://web.push.apple.com/abc', 'https://example.com/', 'https://web.push.apple.com.example.com/', 'https://evilpush.apple.com/',
    'https://push.apple.com/', 'https://fcm.googleapis.com.example.com/', 'https://storage.googleapis.com/', 'https://web.push.apple.com:8443/abc',
    'https://user@web.push.apple.com/abc', 'https://localhost/', 'https://127.0.0.1/', 'web.push.apple.com/abc', '', 7,
  ])('refuses the address %s', async endpoint => {
    expect(await parseTarget({endpoint, keys: (await createPhone()).keys})).toBeNull()
  })

  it('refuses keys that could not be encrypted to', async () => {
    const {keys} = await createPhone()
    const offCurve = toBase64Url(new Uint8Array(65).fill(4))
    for (const bad of [{...keys, auth: 'short'}, {...keys, auth: '****'}, {...keys, p256dh: offCurve}, {...keys, p256dh: ''}, {}, null])
      expect(await parseTarget({endpoint: APPLE, keys: bad})).toBeNull()
    for (const bad of [null, 'text', []]) expect(await parseTarget(bad)).toBeNull()
  })
})

describe('sendPush', () => {
  const send = async (answer: () => Promise<Response>) => {
    const [phone, vapid] = [await createPhone(), await createVapidKey()]
    const fetcher = vi.fn<typeof fetch>(answer)
    const status = await sendPush({endpoint: APPLE, keys: phone.keys}, 'hello', {vapid, subject: 'https://app.example', ttlSeconds: 60, urgency: 'high', fetcher})
    const [url, init] = fetcher.mock.calls[0]
    return {status, url, init: init!, headers: new Headers(init!.headers), phone, vapid}
  }

  it('sends a signed, encrypted request', async () => {
    const {status, url, init, headers, phone, vapid} = await send(async () => new Response(null, {status: 201}))
    expect([status, url, init.method]).toEqual([201, APPLE, 'POST'])
    expect(headers.get('ttl')).toBe('60')
    expect(headers.get('urgency')).toBe('high')
    expect(headers.get('content-encoding')).toBe('aes128gcm')
    expect(await decrypt(init.body as Uint8Array<ArrayBuffer>, phone)).toBe('hello')
    const claims = await readVapid(headers.get('authorization')!)
    expect(claims).toMatchObject({aud: 'https://web.push.apple.com', sub: 'https://app.example', key: vapidPublicKey(vapid)})
    const hoursLeft = (claims.exp - Date.now() / 1000) / 3600
    expect(hoursLeft).toBeGreaterThan(1)
    expect(hoursLeft).toBeLessThan(24) // RFC 8292 rejects anything longer
  })

  it('never follows a redirect, and reports a failed connection as 0', async () => {
    expect((await send(async () => new Response(null, {status: 307, headers: {location: 'https://example.com'}}))).init.redirect).toBe('manual')
    expect((await send(() => Promise.reject(new Error('no network')))).status).toBe(0)
  })
})
