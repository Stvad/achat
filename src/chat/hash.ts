/** SHA-256 of a text or its bytes, as public/sw.js counts it for the code of an extension. */
export const hashOf = async (text: string | Uint8Array<ArrayBuffer>): Promise<string> =>
  [...new Uint8Array(await crypto.subtle.digest('SHA-256', typeof text === 'string' ? new TextEncoder().encode(text) : text))].map(byte => byte.toString(16).padStart(2, '0')).join('')

/** UTF-8 as text, with a mark at its beginning that `Response.text()` leaves out, and the hash counts. Throws if it's anything else. */
export const everyCharacterOf = (bytes: AllowSharedBufferSource): string => new TextDecoder('utf-8', {fatal: true, ignoreBOM: true}).decode(bytes)
