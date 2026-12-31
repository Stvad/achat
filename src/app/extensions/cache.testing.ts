import {vi} from 'vitest'

/** Keeps the code of extensions as the browser's cache does, by its address. Gives what's in there. */
export const keepCodeHere = (): Map<string, string> => {
  const kept = new Map<string, string>()
  const cache = {put: async (key: string, value: Response) => void kept.set(key, await value.text()), match: async (key: string) => (kept.has(key) ? new Response(kept.get(key)) : undefined), delete: async (key: string) => kept.delete(key)}
  vi.stubGlobal('caches', {open: async () => cache, delete: async () => kept.clear()})
  return kept
}
