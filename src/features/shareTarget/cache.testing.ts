/** The browser's cache, as far as sharing needs it. `kept` is what public/sw.js put there, by its key. */
export const createCaches = (kept: Map<string, FormData>) => ({
  open: async () => ({
    keys: async () => [...kept.keys()].map(url => ({url})),
    match: async ({url}: {url: string}) => kept.has(url) ? {formData: async () => kept.get(url)!} : undefined,
    delete: async (key: string | {url: string}) => kept.delete(typeof key === 'string' ? key : key.url),
  }),
  delete: async () => kept.clear(),
})
