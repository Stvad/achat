import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import {watchArrival} from './arrival'

beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())
const setUp = () => {
  const told: boolean[] = []
  return {told, rooms: watchArrival(arrives => told.push(arrives))}
}
const pass = (seconds: number) => vi.advanceTimersByTime(seconds * 1000)

it('says after 45 seconds without an answer that nothing arrives, and again for whoever begins to listen', () => {
  const {told, rooms} = setUp()
  rooms.asked()
  pass(44)
  expect(told).toEqual([])
  pass(1)
  expect(told).toEqual([false])
  pass(10)
  expect(told).toEqual([false, false, false])
})

it('says so after 30 seconds when the server refuses, but doesn’t begin to count again each time that it does', () => {
  const {told, rooms} = setUp()
  rooms.asked()
  rooms.refused()
  pass(29)
  expect(told).toEqual([])
  pass(1)
  expect(told).toEqual([false])
  rooms.arrived()
  told.length = 0
  for (let i = 0; i < 9; i++) {
    expect(told).toEqual([])
    pass(5)
    if (i > 3) rooms.refused()
  }
  expect(told).toEqual([false])
})

it('says once that something arrives again, and nothing as long as it always does', () => {
  const {told, rooms} = setUp()
  rooms.asked()
  for (let i = 0; i < 10; i++) {
    pass(40)
    rooms.asked()
    rooms.arrived()
  }
  expect(told).toEqual([])
  pass(45)
  rooms.arrived()
  rooms.arrived()
  expect(told).toEqual([false, true])
})

it('gives a new request its time when the engine ended the one before, but takes nothing back', () => {
  const {told, rooms} = setUp()
  rooms.asked()
  pass(40)
  rooms.beginAnew()
  pass(40)
  expect(told).toEqual([])
  pass(5)
  rooms.beginAnew()
  expect(told).toEqual([false])
})

it('stops when nobody has asked for two minutes, as after signing out, but takes nothing back', () => {
  const {told, rooms} = setUp()
  rooms.asked()
  pass(125)
  expect(vi.getTimerCount()).toBe(0)
  expect(told).not.toContain(true)
  told.length = 0
  pass(600)
  rooms.asked()
  pass(44)
  expect(told).toEqual([])
  pass(1)
  expect(told).toEqual([false])
  rooms.arrived()
  expect(told).toEqual([false, true])
})

it('doesn’t go by the clock, and stands still while the device is asleep', () => {
  const {told, rooms} = setUp()
  rooms.asked()
  for (const by of [3_600_000, -7_200_000]) {
    pass(20)
    vi.setSystemTime(Date.now() + by)
  }
  expect(told).toEqual([])
  pass(5)
  expect(told).toEqual([false])
})
