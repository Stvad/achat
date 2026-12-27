import {afterEach, beforeEach, expect, it, vi} from 'vitest'

let isPhone: boolean
beforeEach(() => {
  vi.resetModules()
  vi.stubGlobal('matchMedia', () => ({matches: isPhone}))
  vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:x')
})
afterEach(() => {
  Reflect.deleteProperty(navigator, 'share')
  Reflect.deleteProperty(navigator, 'canShare')
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it.each([
  ['plan\u202Efdp.exe', 'planfdp.exe'], ['plan.pdf', 'plan.pdf'], ['\u202E', 'File'],
])('hands over %j under a name that shows what kind of file it is', async (name, clean) => {
  isPhone = false
  const names: string[] = []
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) { names.push(this.download) })
  await (await import('./save')).save(new Blob(['x']), name)
  isPhone = true
  vi.resetModules()
  Object.assign(navigator, {canShare: () => true, share: async ({files: [file]}: {files: File[]}) => void names.push(file.name)})
  await (await import('./save')).save(new Blob(['x']), name)
  expect(names).toEqual([clean, clean])
})
