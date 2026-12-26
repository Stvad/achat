// A device with a passkey, made of variables. `over` changes what it answers.
import {sha256, toBase64Url, toBytes, type Bytes} from './bytes'
import type {Place} from './passkey'

interface Over {
  type?: string
  origin?: string
  host?: string
  flags?: number
  client?: object
}

const number = (bytes: Bytes): number[] => {
  const first = bytes.findIndex(byte => byte !== 0)
  const digits = [...bytes.slice(first)]
  return [2, digits.length + (digits[0] > 127 ? 1 : 0), ...digits[0] > 127 ? [0] : [], ...digits]
}

export const createDevice = async ({origin, host}: Place) => {
  const {publicKey, privateKey} = await crypto.subtle.generateKey({name: 'ECDSA', namedCurve: 'P-256'}, true, ['sign', 'verify']) as CryptoKeyPair
  const point = new Uint8Array(await crypto.subtle.exportKey('raw', publicKey) as ArrayBuffer)
  const id = crypto.getRandomValues(new Uint8Array(20))
  const clientOf = (type: string, challenge: Bytes, over: Over) => toBytes(JSON.stringify({type: over.type ?? type, challenge: toBase64Url(challenge), origin: over.origin ?? origin, crossOrigin: false, ...over.client}))
  const headOf = async (flags: number, over: Over) => [...await sha256(toBytes(over.host ?? host)), over.flags ?? flags, 0, 0, 0, 0]
  return {
    id: toBase64Url(id),
    create: async (challenge: Bytes, over: Over & {key?: number[]} = {}) => ({
      id: toBase64Url(id), clientData: toBase64Url(clientOf('webauthn.create', challenge, over)),
      authenticatorData: toBase64Url(Uint8Array.of(...await headOf(0x45, over), ...Array<number>(16).fill(0), 0, id.length, ...id,
        ...over.key ?? [0xa5, 1, 2, 3, 0x26, 0x20, 1, 0x21, 0x58, 0x20, ...point.slice(1, 33), 0x22, 0x58, 0x20, ...point.slice(33)])),
    }),
    sign: async (challenge: Bytes, over: Over = {}) => {
      const [client, head] = [clientOf('webauthn.get', challenge, over), Uint8Array.of(...await headOf(0x05, over))]
      const raw = new Uint8Array(await crypto.subtle.sign({name: 'ECDSA', hash: 'SHA-256'}, privateKey, Uint8Array.of(...head, ...await sha256(client))))
      const numbers = [...number(raw.slice(0, 32)), ...number(raw.slice(32))]
      return {id: toBase64Url(id), clientData: toBase64Url(client), authenticatorData: toBase64Url(head), signature: toBase64Url(Uint8Array.of(0x30, numbers.length, ...numbers))}
    },
  }
}
