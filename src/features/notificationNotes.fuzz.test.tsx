// A list of notes in Settings, opened and closed again while the notes and what's said about whoever keeps them come late, fail or never come. What
// it shows is always of the last time that it was opened.
import fc from 'fast-check'
import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {expect, vi} from 'vitest'
import {fuzz} from '../fuzz.testing'
import {NotificationNotes, type Note} from './notificationNotes'

interface Outcome { ms: number; how: 'comes' | 'fails' | 'never' }
const outcome = fc.record({ms: fc.constantFrom(0, 5, 40, 300), how: fc.constantFrom('comes', 'comes', 'comes', 'fails', 'never')}) as fc.Arbitrary<Outcome>
const step = fc.record({does: fc.constantFrom('open', 'open', 'close', 'copy', 'wait'), ms: fc.constantFrom(0, 1, 10, 50, 400), notes: outcome, keeper: outcome})

fuzz('shows and copies what belongs to the last time it was opened, whatever comes when', 150, fc.asyncProperty(fc.array(step, {minLength: 2, maxLength: 14}), async steps => {
  vi.useFakeTimers()
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  let copied = ''
  vi.stubGlobal('navigator', {clipboard: {writeText: async (text: string) => { copied = text }}})
  const page = document.createElement('div')
  const root = createRoot(page)
  try {
    /** Each opening: how it's to end, and what has come of it. */
    const openings: {notes: Outcome; keeper: Outcome; at: number}[] = []
    let asked = 0
    const after = async <T,>({ms, how}: Outcome, value: T): Promise<T> => {
      await new Promise(resolve => { if (how !== 'never') setTimeout(resolve, ms) })
      if (how === 'fails') throw new Error(`failure ${asked}`)
      return value
    }
    const read = () => {
      const number = openings.length
      return after(openings.at(-1)!.notes, {notes: [{at: 1, agent: `notes ${number}`}]}).catch(() => { throw new Error(`failure ${number}`) })
    }
    const aboutKeeper = () => {
      asked = openings.length
      return after(openings.at(-1)!.keeper, `keeper ${asked}`)
    }
    await act(async () => root.render(<NotificationNotes title="List" about="" read={read} aboutKeeper={aboutKeeper} outcomeOf={({agent}: Note) => agent} detailsOf={() => ''} />))
    const details = page.querySelector('details')!
    /** Whose notes were there last: they stay until others come. */
    let shown = 0
    const check = () => {
      const number = openings.length
      const last = openings.at(-1)
      if (!last) return
      const has = ({ms, how}: Outcome) => (how !== 'never' && Date.now() >= last.at + ms ? how : 'nothing')
      if (has(last.notes) === 'comes') shown = number
      const keeper = {comes: `keeper ${number}`, fails: '', nothing: 'Asking what shows notifications here…'}[has(last.keeper)]
      const text = (selector: string) => page.querySelector(selector)?.textContent ?? ''
      expect([text('li').replace(/^.*: /, ''), text('[role=status]'), text('[role=alert]')])
        .toEqual([shown ? `notes ${shown}` : '', keeper, has(last.notes) === 'fails' ? `failure ${number}` : ''])
      if (text('button') !== 'Copied') return
      expect(copied.includes(`keeper ${number}`), 'what was copied is all there is').toBe(has(last.keeper) === 'comes')
      if (shown) expect(copied).toContain(`: notes ${shown}. `)
    }
    for (const {does, ms, notes, keeper} of steps) {
      await act(async () => {
        if (does === 'open' && !details.open) {
          openings.push({notes, keeper, at: Date.now()})
          details.open = true
        } else if (does === 'close') details.open = false
        else if (does === 'copy') page.querySelector('button')?.click()
        await vi.advanceTimersByTimeAsync(ms)
      })
      check()
    }
    await act(async () => { await vi.advanceTimersByTimeAsync(1000) })
    check()
  } finally {
    await act(async () => root.unmount())
    warn.mockRestore()
    vi.unstubAllGlobals()
    vi.useRealTimers()
  }
}))
