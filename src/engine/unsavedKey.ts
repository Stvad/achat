// Remembers that a recovery key was made here and nobody has shown yet that they saved it. Never the
// key itself. It must be noted before the key is made: the app can close at any moment after that.

const UNSAVED_KEY = 'achat.recovery-key-unsaved'
const listeners = new Set<() => void>()
const changed = () => listeners.forEach(listener => listener())

export const noteUnsavedKey = (userId: string): void => {
  try {
    localStorage.setItem(UNSAVED_KEY, userId)
  } catch (error) {
    console.warn('It can’t be noted that the recovery key isn’t saved yet', error)
  }
  changed()
}
export const forgetUnsavedKey = (): void => {
  localStorage.removeItem(UNSAVED_KEY)
  changed()
}
export const isKeyUnsaved = (userId: string): boolean => localStorage.getItem(UNSAVED_KEY) === userId
export const watchUnsavedKey = (listener: () => void): (() => void) => {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}
