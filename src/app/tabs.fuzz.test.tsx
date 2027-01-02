import fc from 'fast-check'
import {act, useState} from 'react'
import {createRoot, type Root} from 'react-dom/client'
import {expect, it, vi} from 'vitest'
import {createDevice} from '@/chat/drafts.testing'
import {isErasing} from '@/engine/device'
import type {EngineReply, EngineRequest} from '@/engine/messages'
import type {OAuthCallback} from '@/engine/oauth'
import {fuzz} from '@/fuzz.testing'
import {App} from './App'
import {Browser, type Page, type Runner} from './browser.testing'
import type {Answer, Question} from './Question'
import {settingsHref} from './route'

// Several tabs of the real app, with the engine's worker and the browser replaced. Whatever the
// person, the browser and the server do, and in whatever order, a login that nobody asked to erase
// stays, one that somebody did ask to erase goes, and only one engine works at a time.

const outside = vi.hoisted(() => ({forget: async () => {}, stayOpen: () => () => {}, mayInterrupt: (): boolean => true, canStillDraw: async () => true, unsent: [] as (() => Promise<null>)[], deleteIndex: (async () => {}) as (wanted: () => boolean) => Promise<void>, showQuestion: (async () => ({answer: null})) as (question: Question, at: {signal: AbortSignal; again: () => Promise<unknown>}) => Promise<{answer: Answer; now?: unknown}>}))
vi.mock('@/features', () => ({features: []}))
vi.mock('@/features/messagePush', () => ({forgetNotifications: () => outside.forget(), forgetKept: async () => {}, lookAtKept: async () => ({match: async () => undefined})}))
vi.mock('@/features/transcription/useTranscription', () => ({forgetTranscriptions: async () => {}}))
vi.mock('@/engine/searchIndex', () => ({noteSearchIndex: () => {}, deleteSearchIndex: (wanted: () => boolean) => outside.deleteIndex(wanted)}))
vi.mock('@/chat/engineChat', () => ({
  createEngineChat: () => ({subscribe: () => () => {}, version: () => 0, ready: () => true, dispose: () => {}, drafts: createDevice().reopen(), ownExtensions: {list: () => null}, arrivals: {watch: () => () => {}}}),
}))
vi.mock('./stayOpen', () => ({stayOpen: () => outside.stayOpen(), mayInterrupt: () => outside.mayInterrupt(), hasUnsentHere: () => false, forgetUnsentHere: () => {}, unsentHere: {now: () => outside.unsent, subscribe: () => () => {}}}))
vi.mock('./Question', () => ({showQuestion: (...given: Parameters<typeof outside.showQuestion>) => outside.showQuestion(...given), Answers: () => null}))
vi.mock('./ask', async original => ({...await original<object>(), callOffQuestions: () => {}})) // all tabs are one page here, and the end of a login is only that of its own
vi.mock('./drawing', () => ({canStillDraw: () => outside.canStillDraw()}))
vi.mock('./RoomList', () => ({RoomList: () => null}))
vi.mock('./RecoveryBanner', () => ({RecoveryBanner: () => null}))
vi.mock('./recovery/RecoverySetting', () => ({RecoverySetting: () => null}))
vi.mock('./OldVersionBanner', () => ({OldVersionBanner: () => null}))
vi.mock('./SignIn', () => ({
  SignIn: ({onPassword}: {onPassword: (details: object) => Promise<void>}) => {
    const [busy, setBusy] = useState(false)
    return <button disabled={busy} onClick={() => { setBusy(true); onPassword({}).catch(() => setBusy(false)) }}>Sign in</button>
  },
}))

const SESSION = 'achat-session'
/** A new login gets the same name once the one before is erased, as in the engine. */
const storeOf = (user: string) => `achat-account-${user}`

interface Saved {
  login: number
  /** Ann or Bob, who take turns on this device. */
  user: string
  /** False after the server ended the session. The messages and keys are still there then. */
  active: boolean
}

class World {
  readonly browser: Browser
  readonly views = new Map<Page, {root: Root; element: HTMLElement}>()
  readonly engines: FakeEngine[] = []
  /** Logins somebody asked to erase. */
  readonly unwanted = new Set<number>()
  /** What each was asked before it began to erase, and who was signed in. */
  private readonly confirmed = new Map<Page, {question: string; login?: number | null}>()
  /** Tabs of which achat finds that they can't draw, rightly or not. */
  readonly blind = new Set<Page>()
  /** How often anybody was asked something. */
  questions = 0
  /** What they say to that. */
  agrees = true
  /** Who signs in next. */
  user = 'ann'
  /** Then some of the login may stay, if the tab that knew about it was frozen or closed. Another must still not go. */
  lostNote = false
  private note: string | null = null
  logins = 0
  /** Whose messages the search index has, which isn't in a database. */
  indexOf: number | null = null
  /** Codes from the server's sign-in page. It takes each of them once. */
  private codes = 0
  private readonly usedCodes = new Set<string>()
  /** Collected, because the app would catch what's thrown in the middle of its work. */
  private readonly wrongs: string[] = []

  wrong(what: string) {
    this.wrongs.push(what)
  }

  check() {
    // A tab that has just woken up may not have heard yet that another one took its place.
    const running = this.engines.filter(({ended, page}) => !ended && !page.frozen && this.browser.isUpToDate(page))
    if (running.length > 1) this.wrong('Two engines run at once')
    if (this.wrongs.length) throw new Error(this.wrongs[0])
  }

  /** From when the app has noted it, a login has to go. Said in a tab whose place another one has taken, it
   *  doesn't count: that one may have a new login. */
  private noticeErasing() {
    const [note, page] = [localStorage.getItem('achat.erasing'), this.browser.current]
    if (note === null || note === this.note) return
    this.note = note
    const {question, login = this.loginIn(page)} = this.confirmed.get(page!) ?? {}
    this.confirmed.delete(page!)
    if (!this.lostNote && question === undefined) this.wrong('The device is being erased, and nobody asked for that')
    else if (login) this.unwanted.add(login)
    // Others only if the question said so.
    for (const other of (this.browser.stores.get(SESSION)?.content ?? []) as Saved[]) if (question?.includes(`@${other.user}:x`) || question?.includes('someone else')) this.unwanted.add(other.login)
  }

  private loginIn(page: Page | null) {
    return this.engines.findLast(other => other.page === page)?.login
  }

  /** As Safari does when the process that keeps it ends. The tab may write it again. */
  loseNote() {
    if (!isErasing()) return
    localStorage.removeItem('achat.erasing')
    this.lostNote = true
  }

  constructor() {
    this.browser = new Browser(async work => {
      await act(work)
      this.noticeErasing()
    }, {
      reload: page => {
        if (page.ended) return
        this.close(page)
        this.starting.push(this.browser.open())
      },
      deleted: (name, content) => {
        for (const {login} of [content as Saved | Saved[]].flat()) if (!this.unwanted.has(login)) this.wrong(`${name} of login ${login} was deleted, and nobody asked for that`)
      },
      // Its engine then ends in the middle of what it was writing, which may be the only copy of a new token.
      robbedAwake: page => {
        if (this.engines.some(engine => engine.page === page && !engine.ended)) this.wrong('A tab that was awake was not asked for its place')
      },
    })
    this.browser.install()
    location.hash = settingsHref // where signing out is, in every tab
    // eslint-disable-next-line @typescript-eslint/no-this-alias
    const world = this
    vi.stubGlobal('Worker', class extends FakeEngine { constructor() { super(world) } })
    const wait = () => new Promise<void>(resolve => this.browser.later(this.browser.current, resolve))
    outside.forget = wait
    // Each tab has its own.
    const staying: Page[] = []
    // The answer takes time, and meanwhile anything can happen.
    outside.showQuestion = ({title, about = []}, {signal, again}) => new Promise(resolve => {
      const page = this.browser.current!
      this.questions++
      this.confirmed.delete(page) // it asks anew
      signal.addEventListener('abort', () => {
        this.confirmed.delete(page)
        resolve({answer: null})
      })
      this.browser.later(page, () => {
        if (signal.aborted) return
        if (!this.agrees) return resolve({answer: 'no'})
        this.confirmed.set(page, {question: [title, ...about].join(' '), login: this.loginIn(page)})
        void again().then(now => signal.aborted || resolve({answer: 'yes', now}))
      })
    })
    outside.stayOpen = () => {
      const page = this.browser.current!
      staying.push(page)
      return () => void staying.splice(staying.indexOf(page), 1)
    }
    outside.mayInterrupt = () => !staying.includes(this.browser.current!)
    vi.stubGlobal('fetch', async (url: string, init?: {body: URLSearchParams}) => {
      const code = init?.body.get('code')
      if (code) this.useCode(code)
      await wait()
      return {ok: true, json: async () => (code ? {access_token: 'token'} : {user_id: `@${this.user}:x`})}
    })
    window.name = ''
    vi.stubGlobal('confirm', () => this.agrees) // what a page that can’t draw asks
    outside.canStillDraw = () => {
      const page = this.browser.current!
      return wait().then(() => !this.blind.has(page))
    }
    outside.deleteIndex = async wanted => {
      await wait()
      if (!wanted() || this.indexOf === null) return
      if (!this.unwanted.has(this.indexOf)) this.wrong(`The search index of login ${this.indexOf} was deleted, and nobody asked for that`)
      this.indexOf = null
    }
  }

  private useCode(code: string) {
    const page = this.browser.current!
    if (this.usedCodes.has(code)) this.wrong('A code from the sign-in page was used twice')
    if (!this.browser.holdsLock(page) && !page.slept) this.wrong('A tab without the place finished signing in')
    this.usedCodes.add(code)
  }

  /** Pages that have been opened, but not run yet. */
  readonly starting: Page[] = []
  private readonly callbacks = new Map<Page, OAuthCallback>()

  async open(callback?: OAuthCallback) {
    const page = this.browser.open()
    if (callback) this.callbacks.set(page, callback)
    this.starting.push(page)
    await this.start()
  }

  /** Somebody went to the server's own page to sign in. An installed app can come back as a new page. */
  async comeBack() {
    const state = String(++this.codes)
    const pending = {state, homeserver: 'https://x', tokenEndpoint: 'https://x/token', clientId: 'c', deviceId: 'D', verifier: 'v'}
    try {
      localStorage.setItem('achat.oauth-pending', JSON.stringify(pending))
    } catch {
      return // it's full, so they never left
    }
    await this.open({state, code: state})
  }

  async start() {
    for (const page of this.starting.splice(0)) {
      const element = document.createElement('div')
      const root = createRoot(element)
      this.views.set(page, {root, element})
      await this.browser.as(page, () => root.render(<App callback={this.callbacks.get(page) ?? null} />))
    }
  }

  close(page: Page) {
    this.browser.close(page)
    this.engines.filter(engine => engine.page === page).forEach(engine => engine.terminate())
  }

  async step(pick: number) {
    const went = await this.browser.step(pick)
    await this.start()
    this.check()
    return went
  }

  buttons(page: Page) {
    return [...this.views.get(page)!.element.querySelectorAll('button')]
  }

  async click(page: Page, button: HTMLButtonElement | undefined) {
    if (!button || page.frozen || !this.browser.isUpToDate(page)) return
    await this.browser.as(page, () => {
      document.body.append(this.views.get(page)!.element)
      button.click()
      this.views.get(page)!.element.remove()
    })
    await this.start()
  }

  async end() {
    this.browser.end()
    await act(async () => this.views.forEach(({root}) => root.unmount()))
  }
}

/** Does with storage what the real one does, as far as tabs could notice. */
class FakeEngine implements Runner {
  readonly page: Page
  ended = false
  login: number | null = null
  private user = 'ann'
  private active = false
  onmessage: ((event: {data: EngineReply}) => void) | null = null
  onerror: (() => void) | null = null

  constructor(private readonly world: World) {
    this.page = world.browser.current!
    world.engines.push(this)
  }

  postMessage({id, request}: {id: number; request: EngineRequest}) {
    this.world.browser.later(this, () => this.answer(request, value => this.send({id, value})), true)
  }

  terminate() {
    this.ended = true
    for (const name of [SESSION, storeOf(this.user)]) this.world.browser.closeStore(this, name)
  }

  private send(reply: EngineReply) {
    this.world.browser.later(this.page, () => !this.ended && this.onmessage?.({data: reply}), true)
  }

  /** `save` puts one in place of whatever there is of the same person. Null takes it away. */
  private onSession(act: (saved: readonly Saved[], save: (user: string, next: Omit<Saved, 'user'> | null) => void) => void) {
    this.world.browser.openStore(this, SESSION, store => {
      const saved = (store.content ?? []) as Saved[]
      act(saved, (user, next) => {
        const newer = this.world.engines.slice(this.world.engines.indexOf(this) + 1)
        if (newer.length) this.world.wrong('An engine whose place another one took still wrote to the saved session')
        const all = [...saved.filter(other => other.user !== user), ...(next ? [{...next, user}] : [])]
        store.content = all.length ? all : undefined
      })
      this.world.browser.closeStore(this, SESSION)
    })
  }

  private answer(request: EngineRequest, reply: (value: unknown) => void) {
    const {browser} = this.world
    const info = ({login, user, active}: Saved) => ({account_id: user, user_id: `@${user}:x`, device_id: `D${login}`, needs_reauth: !active})
    const enter = (saved: Saved) => {
      const {login, user} = saved
      if (this.user !== user) browser.closeStore(this, storeOf(this.user))
      browser.openStore(this, storeOf(user), store => {
        store.content ??= saved
        const kept = (store.content as Saved).login
        if (kept !== login && !this.world.lostNote) this.world.wrong(`Login ${login} found the keys of login ${kept}`)
        this.login = login
        this.user = user
        this.active = true
        this.world.indexOf = login
        reply(info({...saved, active: true}))
      })
    }
    if (request.kind === 'shutdown') return browser.later(this, () => {
      const finish = () => {
        browser.closeStore(this, storeOf(this.user))
        reply(null)
      }
      if (!this.active) return finish()
      this.onSession((_, save) => {
        save(this.user, {login: this.login!, active: true})
        finish()
      })
    })
    switch (request.kind === 'call' && request.method) {
      case 'session.restore':
        return this.onSession(saved => {
          const last = saved.find(({active}) => active)
          if (last) enter(last)
          else reply(null)
        })
      case 'session.list_accounts':
        return this.onSession(saved => {
          this.login ??= saved.findLast(({active}) => !active)?.login ?? null // whom the app asks about
          reply(saved.map(info))
        })
      case 'session.remove_account': {
        const {account_id: user} = (request as {params: {account_id: string}}).params
        return this.onSession((saved, save) => {
          const login = saved.find(other => other.user === user)?.login
          if (login && !this.world.unwanted.has(login)) this.world.wrong(`Login ${login} was taken away, and nobody asked for that`)
          save(user, null)
          reply(null)
        })
      }
      case 'auth.adopt_oauth_session':
      case 'auth.login':
        return this.onSession((saved, save) => {
          const {user} = this.world
          const login = saved.find(other => other.user === user)?.login ?? ++this.world.logins
          save(user, {login, active: true})
          enter({login, user, active: true})
        })
      case 'session.logout':
        // The server's answer, then what the engine makes of it.
        return browser.later(this, () => this.onSession((_, save) => {
          save(this.user, null)
          this.active = false
          reply(null)
        }))
      case 'encryption.sign_out_safety':
        return reply({encryption: {recovery: 'enabled'}, backup_uploaded: true, has_encrypted_rooms: true})
      default:
        return reply(null)
    }
  }

  /** New tokens, which it gets now and then. */
  renew() {
    if (this.active) this.onSession((_, save) => this.active && save(this.user, {login: this.login!, active: true}))
  }

  /** It gets answers, and nothing out of them. */
  stuck() {
    if (this.active) this.send({sync: 'stuck'})
  }

  crash() {
    this.send({crashed: 'It crashed.'})
  }

  /** The server ends the session, which leaves the messages and keys. */
  signOutByServer() {
    if (!this.active) return
    this.onSession((_, save) => {
      if (!this.active) return
      this.active = false
      save(this.user, {login: this.login!, active: false})
      this.send({events: [{type: 'session_ended', reason: 'signed_out'} as never]})
    })
  }
}

const WEIGHTS = {
  step: 12, go: 6, click: 6, visit: 10, freezeWhileSigningOut: 6, open: 3, close: 1, freeze: 3, wake: 8, renew: 3, signOutByServer: 2, crash: 1, failure: 3, handOver: 3, eraseInstead: 2, fill: 1, comeBack: 3, stuck: 3, blind: 2,
}
type Kind = keyof typeof WEIGHTS | 'loseNote'
const happening = (weights: Partial<Record<Kind, number>>) => fc.record({
  kind: fc.oneof(...Object.entries(weights).map(([kind, weight]) => ({weight, arbitrary: fc.constant(kind as Kind)}))),
  pick: fc.nat(20),
})

/** Somebody goes on in a tab until they are signed in there, and could sign out. */
const visit = async (world: World, pick: number, patience = 80) => {
  const {browser} = world
  if (browser.pages.every(({frozen}) => frozen)) await world.open()
  const awake = browser.pages.filter(({frozen}) => !frozen)
  let page = awake.at(pick % awake.length)!
  for (let i = 0; i < patience; i++) {
    if (page.ended) page = browser.pages.at(-1)! // it was loaded again
    const [button] = world.buttons(page)
    if (button?.textContent === 'Sign out') return {page, button}
    if (button && !button.disabled && browser.isUpToDate(page)) await world.click(page, button)
    else await world.step(0)
  }
  return null
}

/** The server ends the session in `page`. False if that never shows. */
const signedOutByServer = async (world: World, page: Page) => {
  world.engines.findLast(engine => engine.page === page && !engine.ended)?.signOutByServer()
  for (let i = 0; i < 80 && !page.ended; i++) {
    if (world.buttons(page)[0]?.textContent === 'Sign in again') return true
    await world.step(0)
  }
  return false
}

/** Then the other person signs in on this device. */
const handOver = async (world: World, pick: number) => {
  const there = await visit(world, pick)
  if (!there || !await signedOutByServer(world, there.page)) return null
  world.user = world.user === 'ann' ? 'bob' : 'ann'
  return visit(world, pick)
}

const getStuck = async (world: World, pick: number) => {
  const there = await visit(world, pick)
  world.engines.findLast(engine => engine.page === there?.page && !engine.ended)?.stuck()
}

const happen = async (world: World, {kind, pick}: {kind: Kind; pick: number}) => {
  const {browser} = world
  const [awake, frozen] = [browser.pages.filter(page => !page.frozen), browser.pages.filter(page => page.frozen)]
  const page = awake.length ? awake[pick % awake.length] : null
  const engine = world.engines.findLast(other => other.page === page && !other.ended)
  switch (kind) {
    case 'step': return void await world.step(pick)
    case 'go':
      for (let i = 0; i < pick * 2; i++) await world.step(0)
      return
    case 'open': return browser.pages.length < 4 ? world.open() : undefined
    case 'click': return page ? world.click(page, world.buttons(page).at(Math.floor(pick / awake.length) % 2)) : undefined
    case 'visit': return void await visit(world, pick)
    case 'freezeWhileSigningOut': {
      const there = await visit(world, pick)
      if (!there) return
      await world.click(there.page, there.button)
      for (let i = 0; i < pick; i++) await world.step(0)
      there.page.frozen = true
      return
    }
    case 'close': return page ? world.close(page) : undefined
    case 'freeze': return void (page && (page.frozen = true))
    case 'wake': return void (frozen.length && (frozen[pick % frozen.length].frozen = false))
    case 'failure': return void browser.failures++
    case 'loseNote': return world.loseNote()
    case 'fill': return browser.fill()
    case 'comeBack':
      if (browser.pages.length < 4) await world.comeBack()
      if (pick % 3) await visit(world, -1)
      return pick % 3 === 2 ? getStuck(world, -1) : undefined
    case 'stuck': return getStuck(world, pick)
    case 'blind': return void (page && world.blind.add(page))
    case 'handOver': return void await handOver(world, pick)
    case 'eraseInstead': {
      const there = await handOver(world, pick)
      if (there && await signedOutByServer(world, there.page)) await world.click(there.page, world.buttons(there.page).at(-1))
      return
    }
    default: return engine?.[kind]()
  }
}

/** Uses achat in one more tab, then closes everything and opens it until it has nothing left to do. */
const finish = async (world: World) => {
  const {browser} = world
  browser.failures = 0
  await world.open()
  // Not while a frozen tab may still have open what has to be erased.
  if (!isErasing() && !await visit(world, -1, 400) && !isErasing() && !world.lostNote) throw new Error('achat can’t be used in a new tab')
  browser.pages.slice().forEach(page => world.close(page))
  await world.open()
  let steps = 0
  while (await world.step(0)) if (++steps > 1000) throw new Error('It never comes to rest')
  const left = [...browser.stores.values()].flatMap(({content}) => (content ? [content as Saved | Saved[]].flat().map(({login}) => login) : [])).concat(world.indexOf ?? [])
  const forgotten = left.find(login => world.unwanted.has(login))
  if (forgotten && !world.lostNote) throw new Error(`Login ${forgotten} should be erased, but some of it is still there and nothing goes on erasing it`)
}

const inWorld = async (story: (world: World) => Promise<void>) => {
  const world = new World()
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  try {
    await world.open()
    await story(world)
    await finish(world)
  } finally {
    await world.end()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  }
}

fuzz('keeps every login until someone asks to erase it, then erases all of it, with one engine at a time', 20, fc.asyncProperty(
  fc.array(happening(WEIGHTS), {maxLength: 40, size: 'max'}), happenings => inWorld(async world => {
    for (const each of happenings) await happen(world, each)
  })))

fuzz('erases no login that nobody asked to erase when the browser loses the note about it either', 20, fc.asyncProperty(
  fc.array(happening({...WEIGHTS, loseNote: 4}), {maxLength: 40, size: 'max'}), happenings => inWorld(async world => {
    for (const each of happenings) await happen(world, each)
  })))

it('leaves nothing that listens, which would keep every case in memory until there’s none left', async () => {
  const heard = vi.fn()
  await inWorld(async () => [window, document].forEach(target => target.addEventListener('online', heard)))
  for (const target of [window, document]) target.dispatchEvent(new Event('online'))
  expect(heard).not.toHaveBeenCalled()
})

it('erases a login when someone signs out', () => inWorld(async world => {
  const {page, button} = (await visit(world, 0))!
  await world.click(page, button)
  for (let i = 0; i < 60; i++) await world.step(0)
  expect([...world.unwanted]).toEqual([1])
  expect([...world.browser.stores.values()].map(({content}) => content)).toEqual([undefined, undefined])
  expect(world.buttons(page).map(({textContent}) => textContent)).toEqual(['Sign in'])
}))

it.each(['Sign out', 'Erase them instead'])('asks about everybody whose login is on this device before it erases them: %s', how => inWorld(async world => {
  const {page} = (await handOver(world, 0))!
  if (how !== 'Sign out') await signedOutByServer(world, page)
  await world.click(page, world.buttons(page).find(({textContent}) => textContent === how))
  for (let i = 0; i < 200; i++) await world.step(0)
  expect([...world.unwanted].sort()).toEqual([1, 2])
  expect(world.buttons(page).map(({textContent}) => textContent)).toEqual(['Sign in'])
}))

it.each([[true, 2], [false, 1]])('asks once, although someone pressed “Sign out” twice, and goes by the answer: %s', (agrees, engines) => inWorld(async world => {
  const {page, button} = (await visit(world, 0))!
  world.agrees = agrees
  await world.browser.as(page, () => {
    document.body.append(world.views.get(page)!.element)
    button.click()
    button.click()
    world.views.get(page)!.element.remove()
  })
  for (let i = 0; i < 80; i++) await world.step(0)
  expect([world.questions, world.engines.length]).toEqual([1, engines])
}))

it('asks nothing any more once the person went on to sign in instead', () => inWorld(async world => {
  const {page} = (await visit(world, 0))!
  await signedOutByServer(world, page)
  const [signIn, eraseThem] = world.buttons(page)
  await world.browser.as(page, () => {
    document.body.append(world.views.get(page)!.element)
    eraseThem.click()
    signIn.click()
    world.views.get(page)!.element.remove()
  })
  await visit(world, 0)
  for (let i = 0; i < 80; i++) await world.step(0)
  expect(world.questions).toBe(0)
}))

it('erases what was signed out and no later login, although there was no room for the note, whenever this tab wakes up', async () => {
  let later = 0
  for (let when = 0; when < 45; when++) await inWorld(async world => {
    const {page, button} = (await visit(world, 0))!
    world.browser.fill()
    await world.click(page, button)
    for (let i = 0; i < when; i++) await world.step(0)
    page.frozen = true
    const other = await visit(world, 0)
    if (world.logins > 1) later++
    page.frozen = false
    if (other) world.close(other.page) // or it would hold up what the first one deletes
    while (await world.step(0));
  })
  expect(later).toBeGreaterThan(5)
})

it('erases a sign-out that two tabs finish, and keeps the next login', async () => {
  let together = 0
  for (let when = 0; when < 12; when++) await inWorld(async world => {
    const {page, button} = (await visit(world, 0))!
    await world.click(page, button)
    while (!isErasing()) await world.step(0)
    for (let i = 0; i < when; i++) await world.step(0)
    if (!isErasing()) return
    page.frozen = true
    await visit(world, 0) // in another tab, which takes over and goes on erasing
    page.frozen = false
    if (isErasing()) together++
    let signedIn = null
    for (let i = 0; i < 6 && !signedIn; i++) signedIn = await visit(world, -1)
    expect(signedIn).not.toBeNull()
    for (let i = 0; i < 200; i++) await world.step(0)
    expect([...world.unwanted]).toEqual([1])
    expect((world.browser.stores.get(SESSION)?.content as Saved[]).map(({login}) => login)).toEqual([2])
  })
  expect(together).toBeGreaterThan(2)
})

it('erases a login although the note about it gets lost, whenever that is', async () => {
  let lost = 0
  for (let when = 0; when < 40; when++) await inWorld(async world => {
    const {page, button} = (await visit(world, 0))!
    await world.click(page, button)
    for (let i = 0; i < when; i++) await world.step(0)
    if (!isErasing()) return
    lost++
    world.loseNote()
    for (let i = 0; i < 80; i++) await world.step(0)
    expect([...world.unwanted]).toEqual([1])
    expect([...world.browser.stores.values()].map(({content}) => content)).toEqual([undefined, undefined])
  })
  expect(lost).toBeGreaterThan(5)
})

it.each(['before', 'after'])('doesn’t stop halfway when somebody signs out just %s this tab finds that it can’t draw, although the note about it gets lost', async order => {
  let stopped = 0
  for (let when = 0; when < 12; when++) for (let lost = 0; lost < 6; lost++) await inWorld(async world => {
    const usual = outside.canStillDraw
    let answer: (() => void) | null = null
    outside.canStillDraw = () => new Promise(resolve => { answer = () => resolve(false) })
    const {page, button} = (await visit(world, 0))!
    outside.canStillDraw = usual
    const acts = [() => world.click(page, button), () => world.browser.as(page, answer!)]
    const [first, second] = order === 'before' ? acts : acts.reverse()
    await first()
    for (let i = 0; i < when; i++) await world.step(0)
    if (page.ended) return
    stopped++
    await second()
    for (let i = 0; i < lost; i++) await world.step(0)
    world.loseNote()
    for (let i = 0; i < 200; i++) await world.step(0)
    if (world.unwanted.size) expect([...world.browser.stores.values()].map(({content}) => content)).toEqual([undefined, undefined])
  })
  expect(stopped).toBeGreaterThan(5)
})

const says = (world: World, page: Page) => world.views.get(page)!.element.textContent

it.each(['before', 'after'])('shows only that it erases, although the server ended the session %s that and the note gets lost', async order => {
  let ended = 0
  for (let when = 0; when < 12; when++) for (const pick of [0, 1, 2]) await inWorld(async world => {
    const {page, button} = (await visit(world, 0))!
    const [engine] = world.engines
    const {onmessage} = engine
    engine.onmessage = event => {
      if ('events' in event.data) ended++
      onmessage!(event)
    }
    if (order === 'before') engine.signOutByServer()
    else await world.click(page, button)
    for (let i = 0; i < when; i++) await world.step(pick)
    if (order === 'before') await world.click(page, button)
    else engine.signOutByServer()
    for (let i = 0; i < 40 && !isErasing(); i++) await world.step(pick)
    world.loseNote()
    if (!says(world, page).startsWith('Erasing')) return // the server was first, or it's done
    while (!page.ended && world.browser.stores.get(SESSION)!.content) {
      expect(says(world, page)).toMatch(/^Erasing/)
      await world.step(pick)
    }
    await visit(world, 0) // a new login, which stays
  })
  expect(ended).toBeGreaterThan(1)
})

it('says that another tab took over, whenever that is while someone signs out', async () => {
  let taken = 0
  for (let when = 0; when < 40; when++) await inWorld(async world => {
    const {page, button} = (await visit(world, 0))!
    await world.open()
    const other = world.browser.pages.at(-1)!
    while (!world.buttons(other).length) await world.step(0)
    await world.click(page, button)
    for (let i = 0; i < when; i++) await world.step(0)
    await world.click(other, world.buttons(other)[0])
    for (let i = 0; i < 150; i++) await world.step(0)
    if (page.ended || !world.engines.some(engine => engine.page === other && !engine.ended)) return
    taken++
    expect(says(world, page)).toMatch(/^achat moved to another tab/)
  })
  expect(taken).toBeGreaterThan(5)
})

it('says that another tab took over, although this one was just signing in', async () => {
  for (let when = 0; when < 14; when++) await inWorld(async world => {
    const [page] = world.browser.pages
    while (!world.buttons(page).length) await world.step(0)
    await world.open()
    const other = world.browser.pages.at(-1)!
    while (!world.buttons(other).length) await world.step(0)
    await world.click(page, world.buttons(page)[0])
    for (let i = 0; i < when; i++) await world.step(0)
    await world.click(other, world.buttons(other)[0])
    for (let i = 0; i < 150; i++) await world.step(0)
    expect(says(world, page)).toMatch(/^achat moved to another tab/)
  })
})

it('leaves another tab its place when it took over a sign-out', () => inWorld(async world => {
  const {page, button} = (await visit(world, 0))!
  await world.click(page, button)
  while (!world.engines[0].ended) await world.step(0) // until then it has open what must be erased
  expect(isErasing()).toBe(true)
  page.frozen = true
  await world.open()
  const other = world.browser.pages.at(-1)!
  for (let i = 0; i < 8; i++) await world.step(0)
  await world.click(other, world.buttons(other)[0])
  for (let i = 0; i < 60; i++) await world.step(0)
  expect(world.buttons(other).map(({textContent}) => textContent)).toEqual(['Sign in'])
  page.frozen = false
  for (let i = 0; i < 60; i++) await world.step(0)
  expect(world.buttons(other).map(({textContent}) => textContent)).toEqual(['Sign in'])
}))

it('erases nothing any more once another tab took over while this one asked about signing out', () => inWorld(async world => {
  const {page, button} = (await visit(world, 0))!
  await world.click(page, button)
  page.frozen = true
  expect((await visit(world, 0))!.page).not.toBe(page)
  page.frozen = false
  for (let i = 0; i < 60; i++) await world.step(0)
  expect(isErasing()).toBe(false)
}))

/** Somebody goes on in `page` until its button says `goal`. */
const goOn = async (world: World, page: Page, goal: string) => {
  for (let i = 0; i < 300; i++) {
    const [button] = world.buttons(page)
    if (button?.textContent === goal) return
    if (button && !button.disabled && world.browser.isUpToDate(page)) await world.click(page, button)
    else await world.step(0)
  }
  throw new Error(`It never says “${goal}”`)
}

it('starts no engine in another tab while this one still forgets what is kept outside of it', () => inWorld(async world => {
  const {page: first, button} = (await visit(world, 0))!
  await world.click(first, button)
  while (!isErasing()) await world.step(0)
  world.close(first)
  const {forget} = outside
  let done: (() => void) | null = null
  outside.forget = () => new Promise(resolve => { done = resolve })
  await world.open()
  const page = world.browser.pages.at(-1)! // which finishes erasing
  while (!done) await world.step(0)
  outside.forget = forget
  const before = world.engines.length
  await world.open()
  const other = world.browser.pages.at(-1)!
  while (!world.buttons(other).length) await world.step(0)
  await world.click(other, world.buttons(other)[0])
  while (world.browser.now < 5000 && await world.step(0));
  expect(world.engines.length).toBe(before)
  await world.browser.as(page, done)
  await goOn(world, other, 'Sign out')
}))

it.each([[true, 3], [false, 2]])('loads a page that can’t draw once by itself, and again only if somebody wants that: %s', (agrees, opened) => inWorld(async world => {
  world.agrees = agrees
  for (let i = 0; i < 2; i++) {
    const page = world.browser.pages.at(-1)!
    world.blind.add(page)
    for (let steps = 0; steps < 100 && !page.ended && await world.step(0); steps++);
  }
  expect(world.browser.pages.at(-1)!.id).toBe(opened)
}))

it.each(['awake', 'frozen'])('starts no engine beside that of a tab that took over while this one looked whether it can still draw, %s', how => inWorld(async world => {
  const {page: first, button} = (await visit(world, 0))!
  await world.click(first, button)
  while (!isErasing()) await world.step(0)
  world.close(first)
  await world.open()
  const page = world.browser.pages.at(-1)! // which finishes erasing
  let answer: (() => void) | null = null
  outside.canStillDraw = () => new Promise(resolve => { answer = () => resolve(true) })
  for (let i = 0; i < 300 && !answer; i++) await world.step(0)
  expect([answer !== null, isErasing()]).toEqual([true, false])
  outside.canStillDraw = async () => true
  await world.open()
  const other = world.browser.pages.at(-1)!
  page.frozen = how === 'frozen'
  await goOn(world, other, 'Sign out')
  page.frozen = false
  await world.browser.as(page, answer!)
  for (let i = 0; i < 60; i++) await world.step(0)
  expect(world.engines.filter(({ended}) => !ended).map(engine => engine.page)).toEqual([other])
}))

it('erases no later login when the note gets lost while this tab hands over its place', () => inWorld(async world => {
  const {page, button} = (await visit(world, 0))!
  await world.open()
  const other = world.browser.pages.at(-1)!
  while (!world.buttons(other).length) await world.step(0)
  // The browser says that this tab has the lock, which is true, and then the answer takes a while.
  let answer: (() => void) | null = null
  let hold = false
  const {query} = navigator.locks
  navigator.locks.query = () => {
    if (!hold || world.browser.current !== page) return query()
    hold = false
    return new Promise(resolve => { answer = () => resolve({held: [{name: 'achat-client', clientId: String(page.id)}]}) })
  }
  await world.click(page, button)
  while ([...world.browser.stores.values()].some(({content}) => content !== undefined)) await world.step(0)
  expect(isErasing()).toBe(true)
  hold = true
  world.loseNote()
  for (let i = 0; i < 100 && !answer; i++) await world.step(0)
  expect(answer).not.toBeNull()
  await goOn(world, other, 'Sign in')
  await world.browser.as(page, answer!)
  expect(isErasing()).toBe(false)
}))
