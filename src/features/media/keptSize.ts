/** What somebody chose in Settings as the size of what they send. Only on this device. */
export const keptSize = <Size extends string>(stored: string, sizes: readonly Size[], otherwise: Size) => ({
  read: (): Size => {
    const kept = localStorage.getItem(stored)
    return sizes.find(size => size === kept) ?? otherwise
  },
  /** False if the device has no room for it. */
  save: (size: Size): boolean => {
    try {
      localStorage.setItem(stored, size)
      return true
    } catch {
      return false
    }
  },
})
