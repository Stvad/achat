// @vitest-environment node
import {beforeEach, describe, expect, it} from 'vitest'
import {fromBase64Url, toBase64Url, toBytes} from './bytes'
import {createDevice} from './device.testing'
import {readNew, readSigned, type Passkey} from './passkey'

const PLACE = {origin: 'https://merge.example', host: 'merge.example'}
const CHALLENGE = toBytes('a challenge')
let device: Awaited<ReturnType<typeof createDevice>>
let passkey: Passkey

beforeEach(async () => {
  device = await createDevice(PLACE)
  passkey = (await readNew(PLACE, await device.create(CHALLENGE)))!.passkey
})

describe('what Chromium answered', () => {
  // Recorded with its virtual authenticator, for a page on this machine.
  const place = {origin: 'http://localhost:53091', host: 'localhost'}
  const RECORDED = {
    created: {
      id: 'Y0wuBvhgtm74Pkv32BqlsK7QyE2LoG0TqjaPMxlEzCQ',
      clientData: 'eyJ0eXBlIjoid2ViYXV0aG4uY3JlYXRlIiwiY2hhbGxlbmdlIjoiWVNCamFHRnNiR1Z1WjJVIiwib3JpZ2luIjoiaHR0cDovL2xvY2FsaG9zdDo1MzA5MSIsImNyb3NzT3JpZ2luIjpmYWxzZX0',
      authenticatorData: 'SZYN5YgOjGh0NBcPZHZgW4_krrmihjLHmVzzuoMdl2NFAAAAAQECAwQFBgcIAQIDBAUGBwgAIGNMLgb4YLZu-D5L99gapbCu0MhNi6BtE6o2jzMZRMwkpQECAyYgASFYIEx7VXFuOvGwGXs9SH0XkoDGY1bJXTSd6of2oIBQkIgzIlggmPKc7mp3QVODWD24X6DZ4XNSZAyyNpRPLOvpAtwwha8',
      spki: 'MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAETHtVcW468bAZez1IfReSgMZjVsldNJ3qh_aggFCQiDOY8pzuandBU4NYPbhfoNnhc1JkDLI2lE8s6-kC3DCFrw'
    },
    signed: {
      id: 'Y0wuBvhgtm74Pkv32BqlsK7QyE2LoG0TqjaPMxlEzCQ',
      clientData: 'eyJ0eXBlIjoid2ViYXV0aG4uZ2V0IiwiY2hhbGxlbmdlIjoiWVNCamFHRnNiR1Z1WjJVIiwib3JpZ2luIjoiaHR0cDovL2xvY2FsaG9zdDo1MzA5MSIsImNyb3NzT3JpZ2luIjpmYWxzZX0',
      authenticatorData: 'SZYN5YgOjGh0NBcPZHZgW4_krrmihjLHmVzzuoMdl2MFAAAAAg',
      signature: 'MEYCIQDhcyzrRwNRoMRu_7uR3Op3BrdVhYPMhnQzdvkmk2CRcQIhAMwZ0MykV8_DIyWBZTsH_cCBxvzkaSVFXOf90TcJdx8G'
    }
  }

  it('is a passkey, and later its signature', async () => {
    const made = await readNew(place, RECORDED.created)
    expect(made?.challenge).toEqual(CHALLENGE)
    // The browser gives the same key in another form, which ends with the point.
    expect(fromBase64Url(RECORDED.created.spki)!.slice(-65)).toEqual(fromBase64Url(made!.passkey.key))
    expect(await readSigned(place, made!.passkey, RECORDED.signed)).toEqual(CHALLENGE)
  })
})

describe('a signature', () => {
  it('gives back the challenge that was signed', async () => {
    expect(await readSigned(PLACE, passkey, await device.sign(CHALLENGE))).toEqual(CHALLENGE)
  })

  it.each([
    ['for another page', {origin: 'https://achat.example'}],
    ['for a page whose address begins the same', {origin: `${PLACE.origin}.evil.example`}],
    ['for another host', {host: 'achat.example'}],
    ['that makes a passkey', {type: 'webauthn.create'}],
    ['from inside another site’s page', {client: {crossOrigin: true}}],
    ['from inside a page that it names', {client: {topOrigin: 'https://evil.example'}}],
    ['without the owner’s finger, face or code', {flags: 0x01}],
    ['without anybody there', {flags: 0x04}],
    ['whose challenge isn’t written properly', {client: {challenge: 'YSBjaGFsbGVuZ2V='}}],
  ])('doesn’t count %s', async (_, over) => {
    expect(await readSigned(PLACE, passkey, await device.sign(CHALLENGE, over))).toBeNull()
  })

  it('doesn’t count from another device, whatever it calls itself', async () => {
    const other = await createDevice(PLACE)
    expect(await readSigned(PLACE, passkey, await other.sign(CHALLENGE))).toBeNull()
    expect(await readSigned(PLACE, passkey, {...await other.sign(CHALLENGE), id: passkey.id})).toBeNull()
  })

  it('doesn’t count for anything but what was signed', async () => {
    const [one, other] = [await device.sign(CHALLENGE), await device.sign(toBytes('another'))]
    expect(await readSigned(PLACE, passkey, {...one, clientData: other.clientData})).toBeNull()
    expect(await readSigned(PLACE, passkey, {...one, id: 'b3RoZXI'})).toBeNull()
    expect(await readSigned(PLACE, passkey, {...one, signature: other.signature})).toBeNull()
  })

  it('counts whatever its two numbers look like, and only in the one spelling', async () => {
    // Some begin with zeros, which are left out.
    for (let count = 0; count < 300; count++) {
      const answer = await device.sign(toBytes(`${count}`))
      expect(await readSigned(PLACE, passkey, answer)).not.toBeNull()
    }
    const answer = await device.sign(CHALLENGE)
    const signature = fromBase64Url(answer.signature)!
    for (const wrong of [signature.slice(1), signature.slice(0, -1), Uint8Array.of(...signature, 0), Uint8Array.of(), Uint8Array.of(0x30, 0), Uint8Array.of(0x30, 4, 2, 0, 2, 0),
      Uint8Array.of(0x31, ...signature.slice(1)), Uint8Array.of(0x30, signature[1] + 1, ...signature.slice(2)), Uint8Array.of(0x30, signature[1], 3, ...signature.slice(3)),
      Uint8Array.of(0x30, signature[1] + 1, ...signature.slice(2), 0), Uint8Array.of(0x30, 38, 2, 33, ...Array<number>(33).fill(1), 2, 1, 1)])
      expect(await readSigned(PLACE, passkey, {...answer, signature: toBase64Url(wrong)})).toBeNull()
    // A letter more or less than needed, or another last one for the same bytes.
    for (const wrong of [`${answer.signature}=`, `${answer.signature}A`.slice(0, 1) + '+', `${toBase64Url(Uint8Array.of(1))[0]}R`]) expect(fromBase64Url(wrong)).toBeNull()
  })

  it.each([{}, {clientData: 5}, {clientData: 'bnVsbA'}, {clientData: 'e30'}, {clientData: '*'}, {authenticatorData: ''}, {authenticatorData: 'AAAA'}, {signature: null}])('that is something else counts for nothing: %j', async over => {
    const answer = Object.keys(over).length ? {...await device.sign(CHALLENGE), ...over} : {}
    expect(await readSigned(PLACE, passkey, answer)).toBeNull()
  })
})

describe('a new passkey', () => {
  it.each([
    ['for another page', {origin: 'https://achat.example'}], ['for another host', {host: 'achat.example'}], ['that is a signature', {type: 'webauthn.get'}],
    ['without the owner’s finger, face or code', {flags: 0x41}], ['without a key', {flags: 0x05}],
    ['of another kind', {key: [0xa4, 1, 1, 3, 0x27, 0x20, 6, 0x21, 0x58, 0x20, ...Array<number>(32).fill(1)]}],
    ['that isn’t on the curve', {key: [0xa5, 1, 2, 3, 0x26, 0x20, 1, 0x21, 0x58, 0x20, ...Array<number>(32).fill(1), 0x22, 0x58, 0x20, ...Array<number>(32).fill(1)]}],
    ['that is cut off', {key: [0xa5, 1, 2]}],
  ])('isn’t taken %s', async (_, over) => {
    expect(await readNew(PLACE, await device.create(CHALLENGE, over))).toBeNull()
  })

  it('isn’t taken if its key is spelled in another way', async () => {
    const start = 37 + 18 + 20
    const answer = await device.create(CHALLENGE)
    for (const at of [0, 4, 9, 10 + 32, 12 + 32]) {
      const bytes = fromBase64Url(answer.authenticatorData)!
      bytes[start + at] ^= 1
      expect([at, await readNew(PLACE, {...answer, authenticatorData: toBase64Url(bytes)})]).toEqual([at, null])
    }
  })

  it('isn’t taken under another’s name', async () => {
    expect(await readNew(PLACE, {...await device.create(CHALLENGE), id: 'b3RoZXI'})).toBeNull()
  })
})
