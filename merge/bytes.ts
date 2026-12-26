export type Bytes = Uint8Array<ArrayBuffer>

export const toBase64Url = (bytes: Bytes): string => btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '')

/** Null unless it's written the one way `toBase64Url` writes it: two spellings of one thing could count twice. */
export const fromBase64Url = (text: unknown): Bytes | null => {
  if (typeof text !== 'string' || !/^[\w-]*$/.test(text)) return null
  try {
    const bytes = Uint8Array.from(atob(text.replaceAll('-', '+').replaceAll('_', '/')), char => char.charCodeAt(0))
    return toBase64Url(bytes) === text ? bytes : null
  } catch {
    return null
  }
}

export const isEqual = (one: Bytes, other: Bytes): boolean => one.length === other.length && one.every((byte, i) => byte === other[i])
export const toBytes = (text: string): Bytes => new TextEncoder().encode(text)
export const sha256 = async (bytes: Bytes): Promise<Bytes> => new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
