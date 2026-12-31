/** Like `indexedDB` on a device where public/sw/kept.js hasn't made its database yet, so that it reads the browser's cache. */
export const noDatabase = {databases: async () => []}
