/** The browser's cache, as far as achat uses it: by address, for a page and its workers alike. */
export const createCaches = () => {
  const all = new Map<string, Map<string, Response>>()
  const addressOf = (of: Request | string | URL) => (of instanceof Request ? of.url : String(of))
  return {
    has: async (name: string) => all.has(name), keys: async () => [...all.keys()], delete: async (name: string) => all.delete(name),
    match: async (of: Request | string) => [...all.values()].map(kept => kept.get(addressOf(of))).find(Boolean)?.clone(),
    open: async (name: string) => {
      const kept = all.get(name) ?? new Map<string, Response>()
      all.set(name, kept)
      return {
        match: async (of: Request | string) => kept.get(addressOf(of))?.clone(), put: async (of: Request | string, response: Response) => void kept.set(addressOf(of), response),
        delete: async (of: Request | string) => kept.delete(addressOf(of)), keys: async () => [...kept.keys()].map(url => ({url})),
      }
    },
  }
}
