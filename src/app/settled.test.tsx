import {act, useState} from 'react'
import {createRoot, type Root} from 'react-dom/client'
import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import {dropFurtherTaps, dropSecondTap, Settled, useSettled} from './settled'
import {pressAt, startTapping} from './settled.testing'

let page: HTMLElement
let root: Root
let clock: ReturnType<typeof startTapping>
beforeEach(() => {
  clock = startTapping()
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  page = document.body.appendChild(document.createElement('div'))
  root = createRoot(page)
})
afterEach(async () => {
  await act(async () => root.unmount())
  page.remove()
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})
const show = (what: React.ReactNode) => act(async () => root.render(what))
const pass = (ms: number) => clock.pass(ms)
const tap = (name = 'Yes', touched?: number) => clock.tap([...page.querySelectorAll('button, a')].find(({textContent}) => textContent === name), touched)

it('drops a press right after another question took the place of the one that was answered', async () => {
  const answered: string[] = []
  const Questions = () => {
    const [left, setLeft] = useState(['one', 'two', 'three'])
    return <Settled>{left.slice(0, 1).map(each => <p key={each}>{each}<button onClick={() => { answered.push(each); setLeft(left.slice(1)) }}>Yes</button></p>)}</Settled>
  }
  await show(<Questions />)
  await tap()
  expect(answered, 'one that has just come could be under a finger that meant something else').toEqual([])
  await pass(500)
  await tap()
  await tap()
  await pass(200)
  await tap()
  expect(answered).toEqual(['one'])
  await pass(500)
  await tap()
  expect(answered).toEqual(['one', 'two'])
})

it('holds for a link beside the buttons too, and lets everything outside alone', async () => {
  const outside = vi.fn()
  await show(<><Settled><p><a href="#there">There</a></p><a href="#all">All of it</a></Settled><button onClick={outside}>Outside</button></>)
  expect(await tap('There')).toBe(false)
  expect(await tap('All of it'), 'that isn’t an answer to anything').toBe(true)
  await tap('Outside')
  expect(outside).toHaveBeenCalledTimes(1)
  await pass(500)
  expect(await tap('There')).toBe(true)
})

it('goes by when the finger touched, however late the page gets to it', async () => {
  const pressed = vi.fn()
  await show(<Settled><button onClick={pressed}>Yes</button></Settled>)
  const touched = clock.now() + 100
  await pass(5000) // the page was busy, so the time is over by now
  await tap('Yes', touched)
  expect(pressed).not.toHaveBeenCalled()
  await tap()
  expect(pressed).toHaveBeenCalledTimes(1)
})

it('can’t be blocked for good by something that comes and goes all the time', async () => {
  const [pressed, flicker] = [vi.fn(), vi.fn()]
  const draw = (times: number) => show(<Settled><button onClick={pressed}>Yes</button><i key={times} ref={flicker} /></Settled>)
  await draw(0)
  let takesTaps = false // as the style has it, at once
  const answered = async (times: number) => {
    pressed.mockClear()
    await draw(times)
    takesTaps = !page.querySelector('[data-settling]')
    await pass(100)
    await tap()
    await pass(200)
    return pressed.mock.calls.length
  }
  const all = []
  for (let times = 1; times <= 12; times++) all.push(await answered(times))
  expect(all.slice(0, 3), 'a few changes in a row are still one').toEqual([0, 0, 0])
  expect(all.slice(4), 'then a tap counts').toEqual(Array(8).fill(1))
  expect(takesTaps).toBe(true)
  await pass(500)
  expect(await answered(13), 'once it was quiet, the next change counts anew').toBe(0)
})

it('leaves a sheet alone that was opened from in there', async () => {
  const pressed = vi.fn()
  await show(<Settled><p><dialog open><button onClick={pressed}>Yes</button></dialog></p></Settled>)
  await tap()
  expect(pressed).toHaveBeenCalledTimes(1)
})

it('goes on working where what holds the buttons comes later', async () => {
  const pressed = vi.fn()
  const Steps = ({step}: {step: string | null}) => {
    const settled = useSettled<HTMLDivElement>()
    return step && <div {...settled}><button key={step} onClick={pressed}>{step}</button></div>
  }
  await show(<Steps step={null} />)
  await pass(500)
  for (const step of ['Cancel', 'They match']) {
    pressed.mockClear()
    await show(<Steps step={step} />)
    await tap(step)
    expect(pressed).not.toHaveBeenCalled()
    await pass(500)
    await tap(step)
    expect(pressed).toHaveBeenCalledTimes(1)
  }
})

it('drops only a second tap in the same place, after one on something that goes away', () => {
  const heard = vi.fn()
  const button = document.body.appendChild(document.createElement('button'))
  button.addEventListener('click', heard)
  const click = (timeStamp: number, clientX: number, type = 'click') => {
    const event = Object.defineProperty(new MouseEvent(type, {bubbles: true, cancelable: true, clientX, clientY: 300}), 'timeStamp', {value: timeStamp})
    button.dispatchEvent(event)
    return event.defaultPrevented
  }
  dropSecondTap({timeStamp: 1000, clientX: 200, clientY: 300})
  expect([click(1150, 212), heard.mock.calls.length], 'nor would a link lead away').toEqual([true, 0])
  expect([click(1150, 212, 'mousedown'), click(1150, 20, 'mousedown')], 'nor would the focus go').toEqual([true, false])
  expect([click(1150, 20), click(1500, 200), heard.mock.calls.length]).toEqual([false, false, 2])
  button.remove()
})

it('takes no press for a second half once there was one elsewhere', () => {
  const goesOn = (type: string, timeStamp: number, clientX?: number) => document.body.dispatchEvent(pressAt(type, timeStamp, {clientX}))
  dropSecondTap({timeStamp: 1000, clientX: 50, clientY: 50})
  expect([goesOn('mousedown', 1050), goesOn('contextmenu', 1060)]).toEqual([false, false])
  goesOn('pointerdown', 1100, 300)
  expect(goesOn('mousedown', 1200)).toBe(true)
})

it('drops all that go on as fast after a double tap, for however long, and none after a pause', async () => {
  const heard: number[] = []
  const button = document.body.appendChild(document.createElement('button'))
  button.addEventListener('click', ({timeStamp}) => heard.push(timeStamp))
  const click = (timeStamp: number, clientX = 200) => button.dispatchEvent(Object.defineProperty(new MouseEvent('click', {bubbles: true, clientX}), 'timeStamp', {value: timeStamp}))
  dropFurtherTaps({timeStamp: 1000, clientX: 200, clientY: 0})
  for (let at = 1300; at < 7000; at += 300) {
    click(at)
    await pass(300)
  }
  expect(heard).toEqual([])
  click(6900, 300)
  click(7200)
  click(7300)
  expect(heard).toEqual([6900, 7200, 7300])
  button.remove()
})

it('leaves the rest of the double tap itself, also after a touch elsewhere, and drops what touches there next, all at the same time', () => {
  const heard: string[] = []
  const all = ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'click']
  const button = document.body.appendChild(document.createElement('button'))
  all.forEach(type => button.addEventListener(type, () => heard.push(type)))
  button.addEventListener('pointerup', () => dropFurtherTaps({timeStamp: 1000, clientX: 100, clientY: 0}), {once: true})
  const send = (types: string[], clientX = 100) => {
    heard.length = 0
    types.forEach(type => button.dispatchEvent(Object.defineProperty(new PointerEvent(type, {bubbles: true, clientX}), 'timeStamp', {value: 1000})))
    return [...heard]
  }
  expect(send(all)).toEqual(all)
  expect(send(all, 300)).toEqual(all)
  expect(send(['click'])).toEqual(['click'])
  expect(send(all)).toEqual([])
  button.remove()
})
