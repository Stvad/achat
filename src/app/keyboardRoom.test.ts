import {expect, it} from 'vitest'
import {keyboardHeights} from './keyboardRoom'

const page = {width: 1194, height: 810, windowHeight: 834}

it('is what the page lost since somebody began to write', () => {
  const heightAt = keyboardHeights(page)
  expect(heightAt({...page, height: 742}, true)).toBe(68)
  expect(heightAt({...page, height: 450}, true), 'the keyboard on the screen instead').toBe(360)
  expect(heightAt(page, true)).toBe(0)
})

it('is nothing when the window itself changes, or nobody writes', () => {
  expect(keyboardHeights(page)({...page, height: 742}, false)).toBe(0)
  expect(keyboardHeights(page)({...page, height: 742, windowHeight: 766}, true), 'a lower window').toBe(0)
  expect(keyboardHeights(page)({width: 834, height: 742, windowHeight: 834}, true), 'turned').toBe(0)
})

it('goes by the new size after the window has changed', () => {
  const heightAt = keyboardHeights(page)
  heightAt({...page, height: 600, windowHeight: 624}, false)
  expect(heightAt({...page, height: 532, windowHeight: 624}, true)).toBe(68)
  const taller = keyboardHeights({...page, height: 700})
  taller(page, true)
  expect(taller({...page, height: 742}, true)).toBe(68)
})
