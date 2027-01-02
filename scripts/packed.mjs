// The engine is uploaded compressed, because Cloudflare takes no file as large as it is. The Worker sends it under its usual
// name (worker/packed.ts), and the browser unpacks it: docs/decisions/0034-the-engine-compressed.md.
import {readdirSync, readFileSync} from 'node:fs'
import {join} from 'node:path'
import {brotliCompressSync, brotliDecompressSync, constants} from 'node:zlib'

const ENDING = '.br'
/** 11 would make the engine an eighth smaller, and every build almost a minute longer. */
const QUALITY = 9
const MOST_UNPACKED = 200_000_000

export const pack = bytes => brotliCompressSync(bytes, {params: {[constants.BROTLI_PARAM_QUALITY]: QUALITY, [constants.BROTLI_PARAM_SIZE_HINT]: bytes.length}})
export const packedName = name => `${name}${ENDING}`

/** The files of a build that are packed, by the names under which the app asks for them. */
export const packedIn = folder => readdirSync(join(folder, 'assets')).filter(name => name.endsWith(ENDING)).map(name => name.slice(0, -ENDING.length))
export const readPacked = (folder, name) => brotliDecompressSync(readFileSync(join(folder, 'assets', packedName(name))), {maxOutputLength: MOST_UNPACKED})
