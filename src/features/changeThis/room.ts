const KEY = 'achat.asks-claude-in '

/** The conversation that Claude is in. achat can't know, and the person has to say so once. */
export const claudesRoom = {
  read: (me: string) => localStorage.getItem(KEY + me),
  save: (me: string, roomId: string) => localStorage.setItem(KEY + me, roomId),
}
/** For signing out. */
export const forgetClaudesRoom = async () => Object.keys(localStorage).filter(key => key.startsWith(KEY)).forEach(key => localStorage.removeItem(key))
