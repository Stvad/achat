// Shared with the service worker, and only for browsers that can deliver in the background (background.ts).
import '../../public/sw/deliveries.js'
import '../../public/sw/login.js'

export const {giveToBrowser} = globalThis as unknown as {giveToBrowser: (registration: object) => Promise<void>}
