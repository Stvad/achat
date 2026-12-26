/** The browser's cache, as far as sharing needs it. `kept` is what public/sw.js put there, by its key. */
export const createCaches = (kept: Map<string, FormData>) => {
  let isThere = false
  const urlOf = (key: string | {url: string}) => typeof key === 'string' ? key : key.url
  const cache = {
    keys: async () => [...kept.keys()].map(url => ({url})),
    match: async (key: string | {url: string}) => kept.has(urlOf(key)) ? {formData: async () => kept.get(urlOf(key))!} : undefined,
    delete: async (key: string | {url: string}) => kept.delete(urlOf(key)),
  }
  return {
    has: async () => isThere || kept.size > 0,
    open: async () => {
      isThere = true
      return cache
    },
    delete: async () => {
      isThere = false
      kept.clear()
    },
  }
}
