import {expect, it} from 'vitest'
import {frameAttachment} from './engine'

it('puts a file and its thumbnail behind a header the engine can read', async () => {
  const framed = await frameAttachment(new Blob(['file!']), {file: new Blob(['th']), width: 80, height: 60})
  const header = new DataView(framed.buffer)
  expect([header.getBigUint64(0, true), header.getBigUint64(8, true), header.getUint32(16, true), header.getUint32(20, true)]).toEqual([5n, 2n, 80, 60])
  expect(new TextDecoder().decode(framed.slice(24))).toBe('file!th')
  expect((await frameAttachment(new Blob(['file!']), null)).length).toBe(29)
})
