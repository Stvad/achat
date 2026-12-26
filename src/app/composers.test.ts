import {expect, it, vi} from 'vitest'
import {createComposers} from './composers'

const send = async () => {}

it('keeps a draft for each room', () => {
  const composers = createComposers()
  composers.setText('a', 'half a thought')
  expect(composers.read('a').text).toBe('half a thought')
  expect(composers.read('b')).toMatchObject({text: '', mode: null})
})

it('puts the draft aside while a mode brings its own text, then gives it back', () => {
  const composers = createComposers()
  composers.setText('a', 'half a thought')
  composers.start('a', {label: 'Editing', text: 'old words', send})
  composers.start('a', {label: 'Editing', text: 'other words', send})
  expect(composers.read('a').text).toBe('other words')
  composers.finish('a')
  expect(composers.read('a')).toMatchObject({text: 'half a thought', mode: null})
})

it('goes on with what is typed when a mode brings no text, and starts empty after sending', () => {
  const composers = createComposers()
  composers.setText('a', 'half a thought')
  composers.start('a', {label: 'Replying', send})
  expect(composers.read('a').text).toBe('half a thought')
  composers.finish('a', {sent: true})
  expect(composers.read('a')).toMatchObject({text: '', mode: null})
})

it('tells listeners about each change', () => {
  const composers = createComposers()
  const listener = vi.fn()
  const stop = composers.subscribe(listener)
  composers.setText('a', 'x')
  stop()
  composers.setText('a', 'y')
  expect(listener).toHaveBeenCalledTimes(1)
})

it('gives back what didn’t send, without losing what was typed since', () => {
  const composers = createComposers()
  const edit = {label: 'Editing', text: 'old words', send}
  composers.setText('a', 'typed since')
  composers.restore('a', 'didn’t send', null)
  expect(composers.read('a').text).toBe('didn’t send\ntyped since')

  composers.setText('a', 'my draft')
  composers.restore('a', 'new words', edit)
  expect(composers.read('a')).toMatchObject({text: 'new words', mode: edit})
  composers.finish('a')
  expect(composers.read('a').text).toBe('my draft')

  composers.start('a', edit)
  composers.restore('a', 'didn’t send', null)
  expect(composers.read('a').text).toBe('old words')
  composers.finish('a', {sent: true})
  expect(composers.read('a').text).toBe('didn’t send\nmy draft')
})
