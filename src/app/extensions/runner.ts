import type {FacetRuntime} from '@/facets/facet.js'
import {createGuard} from './guard'
import {createLayers, type Reach} from './layers'
import {bring, type Extension} from './offer'
import {createWatch} from './watch'

export type RunState =
  | {kind: 'starting' | 'slow'}
  /** `problems` are parts of it that have no effect. */
  | {kind: 'on'; problems: readonly string[]}
  /** `failed` couldn't be started. `broken` was running, until something it draws couldn't be drawn. */
  | {kind: 'failed' | 'broken'; why: string}

/** Something that should be running: the person's copy of its code, and what it's for. */
export interface Wanted {
  address: string
  reach: Reach
}
interface Run extends Wanted {
  group: string
  state: RunState
}

const SETTLED_MS = 3000
/** Whatever takes longer and then fails has held up all of achat, and would do so at each start. */
const LONGEST_START_MS = 10_000

/** By extension: the addresses of the code that this page has run. It stays in the page even when they're off. */
const ran = new Map<string, Set<string>>()
/** Nobody may sign in on a page where this is true. */
export const hasRunExtensions = () => ran.size > 0

/** As the browsers say that they couldn't get the file of an `import`. */
const isUnreachable = (error: unknown) => error instanceof TypeError && /import/i.test(error.message)
export type Load = (address: string) => Promise<{default: Extension}>
const fromServiceWorker: Load = address => import(/* @vite-ignore */ address) as Promise<{default: Extension}>

/**
 * Starts and stops extensions. It runs only what is on this device already, because the person agreed to it.
 *
 * They run in the page and can reach what the page can. Only what they contribute is limited to their `reach`.
 * `answersAs` gives the name of one that may answer by itself in a room. `onStuck` hears of one that held achat up for long and couldn't be started.
 */
export const createRunner = (runtime: FacetRuntime, load: Load = fromServiceWorker, answersAs: (key: string, roomId: string) => string | null = () => null, onStuck: (key: string) => void = () => {}) => {
  const watch = createWatch()
  const layers = createLayers(runtime)
  const listeners = new Set<() => void>()
  const runs = new Map<string, Run>()
  /** Whose contributions count. While a new version loads, that's the one before it, so that what it shows doesn't come and go. */
  const shown = new Map<string, Run>()
  let version = 0
  const changed = () => {
    version++
    listeners.forEach(listener => listener())
  }
  const drop = (key: string) => {
    shown.delete(key)
    layers.drop(key)
  }

  /** Runs its code with a note of it, in case it never comes back. */
  const watched = (key: string) => <Answer>(act: () => Answer): Answer => {
    const cameBack = watch.begin(key)
    try {
      return act()
    } finally {
      cameBack()
    }
  }

  const start = async (key: string, run: Run) => {
    const isWanted = () => runs.get(key) === run
    const become = (state: RunState) => {
      if (!isWanted()) return
      run.state = state
      changed()
    }
    /** For good, until achat starts again. Later, because React may be drawing. */
    const end = (state: RunState) => queueMicrotask(() => {
      if (isWanted()) drop(key)
      become(state)
    })
    let cameBack = () => {}
    const began = performance.now()
    /** Then the time says nothing: a phone lets such a page sleep. */
    let wasHidden = document.visibilityState === 'hidden'
    const onVisibility = () => { wasHidden = true }
    document.addEventListener('visibilitychange', onVisibility)
    try {
      cameBack = watch.begin(key)
      ran.set(key, (ran.get(key) ?? new Set()).add(run.address))
      const extension = (await load(run.address)).default
      if (!isWanted()) return
      cameBack()
      cameBack = watch.begin(key) // again, in case achat was put away meanwhile
      const {kind, rooms} = run.reach
      const problems: string[] = []
      const tell = (problem: string) => {
        if (problems.includes(problem)) return
        problems.push(problem)
        queueMicrotask(() => { if (run.state.kind === 'on') become({kind: 'on', problems: [...problems]}) }) // React may be drawing
      }
      const guard = createGuard({
        onlyIn: kind === 'room' ? rooms![0] : rooms, isOn: () => isWanted() || shown.get(key) === run, answersAs: roomId => answersAs(key, roomId), watched: watched(key), tell,
        onSlow: () => end({kind: 'slow'}), onBroken: error => end({kind: 'broken', why: String(error)}),
      })
      const brought = bring(extension, kind, guard, tell, rooms)
      shown.set(key, run)
      layers.set(key, run.reach, brought)
      become({kind: 'on', problems})
      // It can also hang in something it began here. If achat still answers after a while, it didn't.
      const settled = watch.begin(key, 'started')
      setTimeout(settled, SETTLED_MS)
    } catch (error) {
      console.warn('An extension couldn’t be started', error)
      if (isWanted()) drop(key) // the version before it
      become({kind: 'failed', why: String(error)})
      if (isWanted() && !wasHidden && !isUnreachable(error) && performance.now() - began > LONGEST_START_MS) onStuck(key)
    } finally {
      cameBack()
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }

  return {
    /** What's contributed to achat, by itself and by extensions. */
    layers,
    subscribe: (listener: () => void) => {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
    version: () => version,
    /** Runs exactly these of a group, by their keys, and leaves alone those that already run like this. What one brought
     *  goes at once, unless it's for a new version in the same place. */
    run: (group: string, wanted: ReadonlyMap<string, Wanted>) => {
      for (const [key, run] of runs) {
        if (run.group !== group) continue
        const still = wanted.get(key)
        const isSamePlace = !!still && JSON.stringify(run.reach) === JSON.stringify(still.reach)
        if (isSamePlace && run.address === still.address) continue
        runs.delete(key)
        if (!isSamePlace) drop(key)
      }
      for (const [key, each] of wanted) {
        if (runs.has(key)) continue
        const run: Run = {...each, group, state: {kind: 'starting'}}
        runs.set(key, run)
        void start(key, run)
      }
      changed()
    },
    state: (key: string): RunState => runs.get(key)?.state ?? {kind: 'starting'},
    /** Whether code of it, of any version, is still in this page. What it started can go on until achat is opened again. */
    hasRun: (key: string) => ran.has(key),
    /** The same for code of it that isn't what runs now, such as the version before. */
    hasRunOther: (key: string) => [...ran.get(key) ?? []].some(address => address !== runs.get(key)?.address),
    dispose: () => {
      runs.clear() // so that what's loading doesn't start
      shown.clear()
      watch.dispose()
    },
  }
}
export type Runner = ReturnType<typeof createRunner>
