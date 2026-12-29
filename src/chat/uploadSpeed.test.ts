import {beforeEach, expect, it} from 'vitest'
import {forgetUploadNotes, noteUpload} from './uploadNotes'
import {forgetUploadSpeed, noteUploadSpeed, usualUploadSpeed} from './uploadSpeed'

beforeEach(async () => { await Promise.all([forgetUploadSpeed(), forgetUploadNotes()]) })
const sent = (size: number, ms: number) => ({size, sent: size, state: 'sent' as const, sendMs: 0, answerMs: ms, status: 200})

it('knows how fast larger files usually are, whatever a single one was', () => {
  expect(usualUploadSpeed()).toBeNull()
  noteUploadSpeed(8e6, 20_000)
  expect(usualUploadSpeed()).toBe(400_000)
  noteUploadSpeed(2e6, 100_000) // on a train
  expect(usualUploadSpeed()).toBe(400_000)
  noteUploadSpeed(8.6e6, 20_000)
  expect(usualUploadSpeed()).toBe(400_000)
})

it('goes by the last few, and not by small files, which are mostly waiting', () => {
  noteUploadSpeed(900_000, 9_000)
  expect(usualUploadSpeed()).toBeNull()
  for (let i = 0; i < 5; i++) noteUploadSpeed(1e6, 10_000)
  for (let i = 0; i < 5; i++) noteUploadSpeed(1e6, 1_000)
  expect(usualUploadSpeed()).toBe(1e6)
})

it('begins with what the notes about the last uploads say', async () => {
  noteUpload(sent(4e6, 10_000), {readyMs: null, storedMs: null})
  noteUpload({...sent(9e6, 1), state: 'failed'}, {readyMs: null, storedMs: null})
  expect(usualUploadSpeed()).toBe(400_000)
  noteUploadSpeed(1e6, 10_000)
  await forgetUploadNotes()
  expect(usualUploadSpeed(), 'and keeps it once those are gone').toBe(400_000)
  await forgetUploadSpeed()
  expect(usualUploadSpeed()).toBeNull()
})

it.each(['{', '7', '[null, "9", 0, -1]'])('doesn’t trip over what makes no sense (%s)', kept => {
  localStorage.setItem('achat.upload-speeds', kept)
  expect(usualUploadSpeed()).toBeNull()
})
