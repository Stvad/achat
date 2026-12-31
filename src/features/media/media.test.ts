import {expect, it} from 'vitest'
import {frameOf} from './frame'
import {FIT, keepInside, zoomAt} from './zoom'

it('gives a picture the room it will need, whatever its shape', () => {
  expect(frameOf({width: 4000, height: 3000})).toEqual({width: 480, height: 360})
  expect(frameOf({width: 1000, height: 4000})).toEqual({width: 120, height: 480})
  expect(frameOf({width: 200, height: 100})).toEqual({width: 200, height: 100})
  expect(frameOf({width: 9000, height: 10})).toEqual({width: 480, height: 72})
  expect(frameOf({width: 512, height: 512}, true)).toEqual({width: 160, height: 160})
  expect(frameOf({width: null, height: null})).toBeNull()
})

it('zooms around the finger, between the whole picture and eight times that', () => {
  expect(zoomAt(FIT, 2, {x: 100, y: -50})).toEqual({scale: 2, x: -100, y: 50})
  expect(zoomAt({scale: 2, x: -100, y: 50}, 0.5, {x: 100, y: -50})).toEqual(FIT)
  expect(zoomAt(FIT, 100, {x: 0, y: 0}).scale).toBe(8)
  expect(zoomAt({scale: 2, x: 0, y: 0}, 0.1, {x: 0, y: 0}).scale).toBe(1)
})

it('never lets the picture be dragged off the screen', () => {
  const [picture, screen] = [{width: 400, height: 300}, {width: 400, height: 800}]
  expect(keepInside({scale: 3, x: 5000, y: -5000}, picture, screen)).toEqual({scale: 3, x: 400, y: -50})
  expect(keepInside({scale: 1, x: 30, y: 30}, picture, screen)).toEqual(FIT)
})
