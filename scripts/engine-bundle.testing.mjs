import {gzipSync} from 'node:zlib'

/** One entry of a tar archive, as the build writes them. `type` 0 is a plain file. */
export const entry = (name, content = '', {type = '0', prefix = ''} = {}) => {
  const data = Buffer.from(content)
  const header = Buffer.alloc(512)
  header.write(name, 0, 'latin1')
  header.write(`${data.length.toString(8).padStart(11, '0')}\0`, 124, 'latin1')
  header.write(type, 156, 'latin1')
  header.write('ustar\x0000', 257, 'latin1')
  header.write(prefix, 345, 'latin1')
  return Buffer.concat([header, data, Buffer.alloc((512 - (data.length % 512)) % 512)])
}
export const FILES = {
  LICENSE: 'AGPL', 'protocol.ts': 'the types', 'sable_wasm.d.ts': '', 'sable_wasm.js': 'the engine', 'sable_wasm_bg.wasm': 'x'.repeat(1000),
  'sable_search_worker.d.ts': '', 'sable_search_worker.js': '', 'sable_search_worker_bg.wasm': 'x'.repeat(512),
}
export const entriesOf = files => Object.entries(files).map(([name, content]) => entry(name, content))
export const archiveOf = (entries, end = Buffer.alloc(1024)) => gzipSync(Buffer.concat([...entries, end]))
