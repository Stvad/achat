import type {Facet, FacetRuntime} from '@/facets/facet.js'

/** What's contributed to a facet for everywhere and for one room. The same value until that changes. */
export const createRoomFacets = (runtime: FacetRuntime) => {
  const known = new Map<string, Map<string, unknown>>()
  const inRooms = (facetId: string) => {
    const before = known.get(facetId)
    if (before) return before
    const rooms = new Map<string, unknown>()
    known.set(facetId, rooms)
    runtime.onFacetChange(facetId, () => rooms.clear()) // before anyone who reads it again because of this
    return rooms
  }
  return {
    read: <Input, Output>(facet: Facet<Input, Output>, roomId: string): Output => {
      const rooms = inRooms(facet.id)
      if (!rooms.has(roomId)) rooms.set(roomId, runtime.read(facet, roomId))
      return rooms.get(roomId) as Output
    },
    subscribe: (facetId: string, listener: () => void) => {
      inRooms(facetId)
      return runtime.onFacetChange(facetId, listener)
    },
  }
}
