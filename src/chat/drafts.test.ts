import {IDBObjectStore} from 'fake-indexeddb'
import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import {createDrafts, forgetDrafts, hasDrafts} from './drafts'
import {emptyStorage, endPage, LEFT_OVER, loadDrafts, notes, storageOf, stored} from './storage.testing'

beforeEach(() => localStorage.clear())
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it('keeps what was written, for each place and each account', async () => {
  createDrafts('@me:x').save('text', '!a room:x', {text: 'half'})
  createDrafts('@me:x').save('caption', '!a room:x', 'look')
  expect(await hasDrafts()).toBe(true)
  expect([...createDrafts('@me:x').saved('text')]).toEqual([['!a room:x', {text: 'half'}]])
  expect([...createDrafts('@you:x').saved('text')]).toEqual([])
  const drafts = createDrafts('@me:x')
  drafts.save('text', '!a room:x', null)
  expect([...drafts.saved('text')]).toEqual([])
  expect([...drafts.saved('caption')]).toEqual([['!a room:x', 'look']])
})

it('writes nothing after signing out, whatever is still under way', async () => {
  const drafts = createDrafts('@me:x')
  drafts.save('text', '!a', {text: 'half'})
  await forgetDrafts()
  drafts.save('text', '!a', {text: 'it didn’t send'})
  expect([...drafts.saved('text')]).toEqual([])
  expect(localStorage.length).toBe(0)
})

it('leaves alone what a newer tab wrote, once this one has lost its place', () => {
  const frozen = createDrafts('@me:x')
  frozen.save('text', '!a', {text: 'old'})
  createDrafts('@me:x').save('text', '!a', {text: 'newer'}) // in the other tab
  frozen.save('text', '!a', {text: 'old, and didn’t send'})
  expect(frozen.saved('text').get('!a')).toEqual({text: 'newer'})
})

it('goes on when there’s no room, and leaves out what can’t be read', () => {
  localStorage.setItem('achat.draft @me:x text !a', '{"text":')
  const drafts = createDrafts('@me:x')
  expect([...drafts.saved('text')]).toEqual([])
  const getItem = localStorage.getItem.bind(localStorage)
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  const setItem = vi.fn(() => { throw new Error('full') })
  vi.stubGlobal('localStorage', {setItem, getItem})
  drafts.save('text', '!a', {text: 'half'})
  expect(setItem).toHaveBeenCalled()
  vi.restoreAllMocks()
})

it('takes it that something would be lost when the browser can’t tell', async () => {
  vi.useFakeTimers()
  vi.stubGlobal('indexedDB', {open: () => ({})}) // never answers
  const asked = hasDrafts()
  await vi.advanceTimersByTimeAsync(5000)
  expect(await asked).toBe(true)
  vi.useRealTimers()
})

it('tells where files wait, until the last one there has gone', () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {}) // there's no database here
  const {files} = createDrafts('@me:x')
  const heard = vi.fn()
  files.subscribe(heard)
  void files.keep('files', '!a $thread', 1, 'photo')
  void files.keep('recording', '!a $thread', 2, 'first second')
  void files.keep('recording', '!a $thread', 2, 'and the next', 1)
  expect([...files.places()]).toEqual(['!a $thread'])
  expect(files.places()).toBe(files.places())
  void files.drop('files', '!a $thread', 1)
  expect([...files.places()]).toEqual(['!a $thread'])
  void files.drop('recording', '!a $thread', 2)
  expect([...files.places()]).toEqual([])
  expect(heard).toHaveBeenCalledTimes(2)
  files.hold('files', '!b', 3)
  expect([...files.places()]).toEqual(['!b'])
  void files.drop('files', '!b', 3)
  expect([...files.places()]).toEqual([])
  vi.restoreAllMocks()
})

it('knows after a restart where files wait, but not of one that was dropped meanwhile', async () => {
  let answer: (keys: unknown[][]) => void = () => {}
  const later = (result: unknown) => {
    const request = {result, onsuccess: () => {}}
    queueMicrotask(() => request.onsuccess())
    return request
  }
  const store = {
    getAllKeys: () => {
      const request = {result: [] as unknown[][], onsuccess: () => {}}
      answer = keys => { request.result = keys; request.onsuccess() }
      return request
    },
    delete: () => {},
  }
  const transaction = () => {
    const made = {objectStore: () => store, oncomplete: () => {}}
    queueMicrotask(() => made.oncomplete())
    return made
  }
  vi.stubGlobal('indexedDB', {open: () => later({transaction})})
  vi.stubGlobal('IDBKeyRange', {bound: () => null})
  vi.resetModules() // the database of the test before is still open
  const {files} = (await import('./drafts')).createDrafts('@me:x')
  await new Promise(resolve => setTimeout(resolve))
  await files.drop('files', '!a', 1)
  answer([['@me:x', 'files', '!a', 1, 0], ['@me:x', 'files', '!b', 2, 0]])
  await vi.waitFor(() => expect([...files.places()]).toEqual(['!b']))
})

it('says whether something is on the device', async () => {
  emptyStorage()
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  const createDrafts = await loadDrafts()
  const {files} = createDrafts('@me:x')
  expect(await files.keep('files', '!a', 1, 'photo')).toBe(true)
  const put = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(() => { throw new DOMException('full', 'QuotaExceededError') })
  expect(await files.keep('files', '!a', 2, 'another')).toBe(false)
  put.mockRestore()
  await files.drop('files', '!a', 2)
  expect(await files.keep('files', '!a', 2, 'another'), 'nobody wants it any more').toBe(false)
  createDrafts('@me:x') // in another tab
  expect(await files.keep('files', '!a', 3, 'a third')).toBe(false)
  expect((await files.all('files')).map(({id}) => id)).toEqual([1])
})

it('doesn’t bring back a file that was sent while the device was still trying to keep it', async () => {
  emptyStorage()
  const createDrafts = await loadDrafts()
  const {files} = createDrafts('@me:x')
  const {put} = IDBObjectStore.prototype
  let sent: Promise<void> | undefined
  vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementationOnce(function (this: IDBObjectStore, ...given) {
    const request = put.apply(this, given)
    this.transaction.abort() // as Safari's storage does now and then
    sent = files.drop('files', '!a', 1)
    return request
  })
  await files.keep('files', '!a', 1, 'photo')
  expect(sent).toBeDefined()
  await sent
  expect(await files.all('files')).toEqual([])
  expect(await stored()).toBe(0)
})

it('never brings back what was dropped just before achat closed, and deletes it at the next start', async () => {
  emptyStorage()
  const before = (await loadDrafts())('@me:x')
  for (const id of [1, 2]) await before.files.keep('files', '!a', id, 'photo')
  await before.files.keep('files', '!b', 3, 'another')
  void before.files.drop('files', '!a', 1)
  void before.files.drop('files', '!b', 3)
  endPage()
  await new Promise(resolve => setTimeout(resolve))
  expect(await stored(), 'nothing was deleted yet').toBe(3)
  const createDrafts = await loadDrafts()
  createDrafts('@ann:x') // someone else on the same device, whom it’s no business of
  const {files} = createDrafts('@me:x')
  expect((await files.all('files')).map(({id}) => id)).toEqual([2])
  await vi.waitFor(() => expect([...files.places()]).toEqual(['!a']))
  await vi.waitFor(async () => expect([await stored(), notes()]).toEqual([1, []]))
})

it('remembers what was dropped for as long as it can’t be deleted', async () => {
  emptyStorage()
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  await (await loadDrafts())('@me:x').files.keep('files', '!a', 1, 'photo')
  const fails = vi.spyOn(IDBObjectStore.prototype, 'delete').mockImplementation(() => { throw new Error('busy') })
  const {files} = (await loadDrafts())('@me:x')
  await files.drop('files', '!a', 1)
  expect(warn).toHaveBeenCalledWith(LEFT_OVER, expect.anything())
  for (let i = 0; i < 2; i++) expect(await (await loadDrafts())('@me:x').files.all('files')).toEqual([])
  expect(await stored()).toBe(1)
  fails.mockRestore()
  expect(await (await loadDrafts())('@me:x').files.all('files')).toEqual([])
  await vi.waitFor(async () => expect([await stored(), notes()]).toEqual([0, []]))
})

it('deletes what was dropped also when there’s no room to remember it', async () => {
  emptyStorage()
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  const {files} = (await loadDrafts())('@me:x')
  await files.keep('files', '!a', 1, 'photo')
  storageOf(0)
  await files.drop('files', '!a', 1)
  expect(notes()).toEqual([])
  expect(await stored()).toBe(0)
})

it('goes on when it can’t read what was to be deleted', async () => {
  emptyStorage()
  for (const said of ['', 'x', 'null', '{}', '["@me:x"]', '["@me:x","files","!a","1"]']) localStorage.setItem(`achat.dropped ${said}`, '')
  const {files} = (await loadDrafts())('@me:x')
  expect(files.newId()).toBeGreaterThan(0)
  expect(await files.keep('files', '!a', 1, 'photo')).toBe(true)
  expect((await files.all('files')).length).toBe(1)
})

it('never gives a new file the number of one from before, whatever the clock says', async () => {
  emptyStorage()
  vi.spyOn(Date, 'now').mockReturnValue(1_000_000)
  const before = (await loadDrafts())('@me:x').files
  const ids = ['one', 'two', 'three'].map(name => ({name, id: before.newId()}))
  await Promise.all(ids.map(({name, id}) => before.keep('files', '!a', id, name)))
  void before.drop('files', '!a', ids[0].id)
  endPage()
  for (const now of [990_000, 1_000_000, 1_000_001]) {
    vi.spyOn(Date, 'now').mockReturnValue(now)
    const {files} = (await loadDrafts())('@me:x')
    expect(await files.keep('files', '!a', files.newId(), `new at ${now}`)).toBe(true)
  }
  const left = (await (await loadDrafts())('@me:x').files.all('files')).map(({pieces: [name]}) => name)
  expect(left.sort()).toEqual(['new at 1000000', 'new at 1000001', 'new at 990000', 'three', 'two'])
})

it('forgets on signing out what was dropped', async () => {
  emptyStorage()
  const {files} = (await loadDrafts())('@me:x')
  await files.keep('files', '!a', 1, 'photo')
  void files.drop('files', '!a', 1)
  expect(notes().length).toBe(1)
  await forgetDrafts()
  expect(notes()).toEqual([])
  void files.drop('files', '!a', 2)
  expect(notes(), 'nor anything later').toEqual([])
})

it('says nothing of a file that couldn’t be kept because the person signed out', async () => {
  emptyStorage()
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  const {files} = (await loadDrafts())('@me:x')
  vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementationOnce(() => { throw new Error('busy') }).mockImplementationOnce(() => {
    void forgetDrafts()
    throw new Error('closing')
  })
  expect(await files.keep('files', '!a', 1, 'photo')).toBe(false)
  expect(warn).not.toHaveBeenCalled()
})

it('doesn’t offer again what this page has just sent, nor lose what it’s recording, when it looks for leftovers late', async () => {
  emptyStorage()
  const createDrafts = await loadDrafts()
  await createDrafts('@me:x').files.keep('recording', '!a', 1, 'left over')
  const {files} = createDrafts('@me:x')
  const [sent, recording] = [files.newId(), files.newId()]
  await files.keep('recording', '!a', sent, 'first second')
  await files.keep('recording', '!a', recording, 'the next', 1) // the first second takes longer
  const looking = files.all('recording')
  void files.drop('recording', '!a', sent)
  expect(await looking).toEqual([{place: '!a', id: 1, pieces: ['left over']}])
  await files.keep('recording', '!a', recording, 'first second')
  expect((await createDrafts('@me:x').files.all('recording')).at(-1)).toEqual({place: '!a', id: recording, pieces: ['first second', 'the next']})
})

it('leaves a gap where a part couldn’t be kept, so that it can be told', async () => {
  emptyStorage()
  const createDrafts = await loadDrafts()
  const {files} = createDrafts('@me:x')
  await files.keep('recording', '!a', 1, 'first second')
  await files.keep('recording', '!a', 1, 'third', 2)
  expect((await files.all('recording'))[0].pieces).toEqual(['first second', undefined, 'third'])
})

it('says whether a file is on the device, so that its other copy isn’t deleted too early', async () => {
  emptyStorage()
  const createDrafts = await loadDrafts()
  const {files} = createDrafts('@me:x')
  expect(await files.keep('files', '!a', 1, 'photo')).toBe(true)
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(() => { throw new Error('full') })
  expect(await files.keep('files', '!a', 2, 'film')).toBe(false)
  vi.restoreAllMocks()
  createDrafts('@me:x') // in another tab
  expect(await files.keep('files', '!a', 3, 'photo')).toBe(false)
})

it('says when text isn’t on the device, and keeps it once there’s room', () => {
  storageOf(300)
  const drafts = createDrafts('@me:x')
  const heard = vi.fn(() => drafts.texts.areKept())
  drafts.texts.subscribe(heard)
  drafts.save('text', '!a', 'a'.repeat(150))
  expect(drafts.texts.areKept()).toBe(true)
  drafts.save('text', '!b', 'b'.repeat(150))
  drafts.save('text', '!b', 'b'.repeat(151))
  expect(drafts.saved('text').get('!b'), 'a form that opens again still has it').toBe('b'.repeat(151))
  expect(heard.mock.results.map(({value}) => value as boolean)).toEqual([false])
  drafts.save('caption', '!c', 'short')
  expect(drafts.texts.areKept(), 'another one fits, but not all do').toBe(false)
  drafts.save('text', '!a', null)
  expect(heard.mock.results.map(({value}) => value as boolean)).toEqual([false, true])
  expect(createDrafts('@me:x').saved('text')).toEqual(new Map([['!b', 'b'.repeat(151)]]))
})

it('doesn’t call text unkept that was sent meanwhile', () => {
  storageOf(100)
  const drafts = createDrafts('@me:x')
  drafts.save('text', '!a', 'a'.repeat(150))
  expect(drafts.texts.areKept()).toBe(false)
  drafts.save('text', '!a', null)
  expect(drafts.texts.areKept()).toBe(true)
})

it('keeps text although the device was full when achat opened', () => {
  createDrafts('@me:x') // the last time
  const [name] = Object.values(localStorage) as string[]
  const space = storageOf(0)
  const drafts = createDrafts('@me:x')
  expect(Object.values(localStorage)).toEqual([expect.not.stringMatching(name)])
  expect(name).toHaveLength(36) // as long each time, or it wouldn't fit
  drafts.save('text', '!a', 'half')
  expect(drafts.texts.areKept()).toBe(false)
  space.room = 1000
  drafts.save('text', '!a', 'half a word')
  expect(drafts.texts.areKept()).toBe(true)
  expect(drafts.saved('text').get('!a')).toBe('half a word')
})

it('says so when it may not keep anything, because there was no room for its name', async () => {
  const space = storageOf(0)
  const drafts = createDrafts('@me:x')
  space.room = 1000
  drafts.save('text', '!a', 'half')
  expect(drafts.texts.areKept()).toBe(false)
  drafts.save('text', '!a', null)
  expect(drafts.texts.areKept()).toBe(true)
  await forgetDrafts()
  drafts.save('text', '!a', 'it didn’t send')
  expect(Object.keys(localStorage), 'nothing comes back after signing out').toEqual([])
})

it('says nothing in a tab that lost its place, or while signing out', async () => {
  storageOf(1000)
  const frozen = createDrafts('@me:x')
  const drafts = createDrafts('@me:x')
  frozen.save('text', '!a', 'a'.repeat(2000))
  expect(frozen.texts.areKept()).toBe(true)
  await forgetDrafts()
  drafts.save('text', '!a', 'a'.repeat(2000))
  expect(drafts.texts.areKept()).toBe(true)
  expect(Object.keys(localStorage)).toEqual([])
})
