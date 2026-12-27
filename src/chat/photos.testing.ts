import {crc32, inflateSync} from 'node:zlib'

// Plain blue pictures written by macOS (ImageIO), turned on their side, dated, and taken at the Eiffel Tower.
const bytes = (base64: string) => Uint8Array.from(atob(base64), letter => letter.charCodeAt(0))
export const jpeg = bytes('/9j/4AAQSkZJRgABAQAASABIAAD/4QDyRXhpZgAATU0AKgAAAAgAAwESAAMAAAABAAYAAIdpAAQAAAABAAAAMoglAAQAAAABAAAAcAAAAAAAA5ADAAIAAAAUAAAAXKACAAQAAAABAAAAQKADAAQAAAABAAAAMAAAAAAyMDI2OjEyOjI1IDEwOjExOjEyAAAFAAEAAgAAAAJOAAAAAAIABQAAAAMAAACyAAMAAgAAAAJFAAAAAAQABQAAAAMAAADKAAYABQAAAAEAAADiAAAAAAAAADAAAAABAAAAMwAAAAEAAAuQAAAAZAAAAAIAAAABAAAAEQAAAAEAAA+0AAAAZAAAACMAAAAB/+0AOFBob3Rvc2hvcCAzLjAAOEJJTQQEAAAAAAAAOEJJTQQlAAAAAAAQ1B2M2Y8AsgTpgAmY7PhCfv/AABEIADAAQAMBIgACEQEDEQH/xAAfAAABBQEBAQEBAQAAAAAAAAAAAQIDBAUGBwgJCgv/xAC1EAACAQMDAgQDBQUEBAAAAX0BAgMABBEFEiExQQYTUWEHInEUMoGRoQgjQrHBFVLR8CQzYnKCCQoWFxgZGiUmJygpKjQ1Njc4OTpDREVGR0hJSlNUVVZXWFlaY2RlZmdoaWpzdHV2d3h5eoOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4eLj5OXm5+jp6vHy8/T19vf4+fr/xAAfAQADAQEBAQEBAQEBAAAAAAAAAQIDBAUGBwgJCgv/xAC1EQACAQIEBAMEBwUEBAABAncAAQIDEQQFITEGEkFRB2FxEyIygQgUQpGhscEJIzNS8BVictEKFiQ04SXxFxgZGiYnKCkqNTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqCg4SFhoeIiYqSk5SVlpeYmZqio6Slpqeoqaqys7S1tre4ubrCw8TFxsfIycrS09TV1tfY2dri4+Tl5ufo6ery8/T19vf4+fr/2wBDAAICAgICAgMCAgMFAwMDBQYFBQUFBggGBgYGBggKCAgICAgICgoKCgoKCgoMDAwMDAwODg4ODg8PDw8PDw8PDw//2wBDAQICAgQEBAcEBAcQCwkLEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBD/3QAEAAT/2gAMAwEAAhEDEQA/ALFFFFf14fx+FFFFABRRRQAUUUUAf//QsUUUV/Xh/H4UUUUAFFFFABRRRQB//9GxRRRX9eH8fhRRRQAUUUUAFFFFAH//2Q==')
export const heic = bytes('AAAAJGZ0eXBoZWljAAAAAG1pZjFNaVBybWlhZk1pSEJoZWljAAACCG1ldGEAAAAAAAAAIWhkbHIAAAAAAAAAAHBpY3QAAAAAAAAAAAAAAAAAAAAAJGRpbmYAAAAcZHJlZgAAAAAAAAABAAAADHVybCAAAAABAAAADnBpdG0AAAAAAAEAAABhaWluZgAAAAAAAwAAABVpbmZlAgAAAAABAABodmMxAAAAABVpbmZlAgAAAQACAABFeGlmAAAAAClpbmZlAgAAAQADAABtaW1lAGFwcGxpY2F0aW9uL3JkZit4bWwAAAAAKGlyZWYAAAAAAAAADmNkc2MAAgABAAEAAAAOY2RzYwADAAEAAQAAAOZpcHJwAAAAxWlwY28AAAATY29scm5jbHgAAgACAAaAAAAADGNsbGkAywBAAAAAFGlzcGUAAAAAAAAAQAAAADAAAAAJaXJvdAMAAAAQcGl4aQAAAAADCAgIAAAAcWh2Y0MBA3AAAACwAAAAAAAe8AD8/fj4AAALA6AAAQAXQAEMAf//A3AAAAMAsAAAAwAAAwAecCShAAEAI0IBAQNwAAADALAAAAMAAAMAHqAUIEHBjE4h7kWVTcCAgYAgogABAAlEAcBhcshEU2QAAAAZaXBtYQAAAAAAAAABAAEGgQIDBYaEAAAAOmlsb2MAAAAARAAAAwABAAAAAQAABIEAAAAtAAIAAAABAAACPAAAANwAAwAAAAEAAAMYAAABaQAAAAFtZGF0AAAAAAAAAoIAAAAGRXhpZgAATU0AKgAAAAgAAwESAAMAAAABAAYAAIdpAAQAAAABAAAAMoglAAQAAAABAAAAWAAAAAAAAZADAAIAAAAUAAAARAAAAAAyMDI2OjEyOjI1IDEwOjExOjEyAAAFAAEAAgAAAAJOAAAAAAIABQAAAAMAAACaAAMAAgAAAAJFAAAAAAQABQAAAAMAAACyAAYABQAAAAEAAADKAAAAAAAAADAAAAABAAAAMwAAAAEAAAuQAAAAZAAAAAIAAAABAAAAEQAAAAEAAA+0AAAAZAAAACMAAAABPHg6eG1wbWV0YSB4bWxuczp4PSJhZG9iZTpuczptZXRhLyIgeDp4bXB0az0iWE1QIENvcmUgNi4wLjAiPgogICA8cmRmOlJERiB4bWxuczpyZGY9Imh0dHA6Ly93d3cudzMub3JnLzE5OTkvMDIvMjItcmRmLXN5bnRheC1ucyMiPgogICAgICA8cmRmOkRlc2NyaXB0aW9uIHJkZjphYm91dD0iIgogICAgICAgICAgICB4bWxuczpwaG90b3Nob3A9Imh0dHA6Ly9ucy5hZG9iZS5jb20vcGhvdG9zaG9wLzEuMC8iPgogICAgICAgICA8cGhvdG9zaG9wOkRhdGVDcmVhdGVkPjIwMjYtMTItMjVUMTA6MTE6MTI8L3Bob3Rvc2hvcDpEYXRlQ3JlYXRlZD4KICAgICAgPC9yZGY6RGVzY3JpcHRpb24+CiAgIDwvcmRmOlJERj4KPC94OnhtcG1ldGE+CgAAACkoAa+i7kaBfMXF/r/dx//9+Hz7Da/88P/5CZb/DST+n/0+bWumrU2qPw==')

export const latin1 = (text: string) => Uint8Array.from(text, letter => letter.charCodeAt(0))
export const joined = (...parts: Uint8Array[]) => Uint8Array.from(parts.flatMap(part => [...part]))
export const hex = (bytes: Uint8Array) => Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('').replace(/.{72}/g, '$&\n')
export const uint32 = (value: number, little = false) => {
  const four = new Uint8Array(4)
  new DataView(four.buffer).setUint32(0, value, little)
  return four
}
const through = async (content: Uint8Array<ArrayBuffer>, stream: CompressionStream | DecompressionStream) =>
  new Uint8Array(await new Response(new Blob([content]).stream().pipeThrough(stream)).arrayBuffer())

/** The EXIF of `jpeg`, which is a TIFF file. */
export const exif = jpeg.slice(Buffer.from(jpeg).indexOf('Exif') + 6)
/** Says where it was taken in a way that achat can't take out. */
export const unclearHeic = joined(heic, latin1('<exif:GPSLatitude><rdf:value>1</rdf:value></exif:GPSLatitude>'))

/** Any part of a PNG. */
export const pngChunk = (type: string, content: Uint8Array) => joined(uint32(content.length), latin1(type), content, uint32(crc32(joined(latin1(type), content))))

/** A part of a PNG with text, as converters write it. */
export const pngText = async (how: 'plain' | 'compressed' | 'compressed, international', keyword: string, text: string): Promise<Uint8Array<ArrayBuffer>> => {
  if (how === 'plain') return pngChunk('tEXt', latin1(`${keyword}\0${text}`))
  const packed = await through(latin1(text), new CompressionStream('deflate'))
  return how === 'compressed' ? pngChunk('zTXt', joined(latin1(`${keyword}\0\0`), packed)) : pngChunk('iTXt', joined(latin1(`${keyword}\0\x01\0en\0\0`), packed))
}

const START = '\x89PNG\r\n\x1a\n'
/** A PNG of one grey dot, with `extra` parts. */
export const png = (...extra: Uint8Array<ArrayBuffer>[]): File =>
  new File([latin1(START), pngChunk('IHDR', latin1('\0\0\0\x01\0\0\0\x01\x08\0\0\0\0')), ...extra, pngChunk('IDAT', latin1('x\x9cc`\0\0\0\x02\0\x01')), pngChunk('IEND', new Uint8Array())], 'a.png', {type: 'image/png'})

/** Its parts, read with other code than the app's. `intact` is whether the checksum fits. */
png.parts = async (file: Blob): Promise<{type: string; content: Buffer; intact: boolean}[]> => {
  const all = Buffer.from(await file.arrayBuffer())
  const found = []
  for (let at = START.length; at + 12 <= all.length && at + 12 + all.readUInt32BE(at) <= all.length;) {
    const [length, type] = [all.readUInt32BE(at), all.toString('latin1', at + 4, at + 8)]
    found.push({type, content: all.subarray(at + 8, at + 8 + length), intact: crc32(all.subarray(at + 4, at + 8 + length)) === all.readUInt32BE(at + 8 + length)})
    at += 12 + length
  }
  return found
}

/** What it says in words. */
png.texts = async (file: Blob): Promise<{keyword: string; content: string; intact: boolean}[]> => (await png.parts(file)).flatMap(({type, content, intact}) => {
  const text = content.toString('latin1')
  const [keyword] = text.split('\0')
  const start = {tEXt: 1, zTXt: 2, iTXt: text.indexOf('\0', text.indexOf('\0', keyword.length + 3) + 1) + 1 - keyword.length}[type]
  if (!start) return []
  const packed = type === 'zTXt' || (type === 'iTXt' && content[keyword.length + 1] === 1)
  const rest = content.subarray(keyword.length + start)
  return [{keyword, content: (packed ? inflateSync(rest) : rest).toString('latin1'), intact}]
})
