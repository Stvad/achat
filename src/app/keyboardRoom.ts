/** More than the bar an iPad shows over a page while a real keyboard is connected, and less than any keyboard on the screen. */
const HIGHEST_BAR_PX = 100

interface Size { width: number; height: number; /** Of the window, which a keyboard doesn't change. */ window: number }

/** How much of the page a keyboard takes, from each size the page gets and whether somebody is writing then. */
export const keyboardHeights = (start: Size) => {
  let whole = start
  return (now: Size, isWriting: boolean): number => {
    if (!isWriting || now.width !== whole.width || now.window !== whole.window || now.height > whole.height) whole = now
    return whole.height - now.height
  }
}

const size = (): Size => ({width: innerWidth, height: document.documentElement.clientHeight, window: outerHeight})
const isWriting = () => !!document.activeElement?.matches('input, textarea, [contenteditable]')
/** An iPad can say that it's a Mac. */
const hasAppleKeyboard = () => /iPhone|iPad/.test(navigator.platform) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)

/** Tells the stylesheet what of a keyboard is on the screen. Since Safari 27.3 the page gets lower for it (`interactive-widget` in
 *  index.html), also for the bar, which covers only the middle, and the safe area below is still reported then. */
export const makeRoomForKeyboard = () => {
  if (!hasAppleKeyboard()) return
  const heightAt = keyboardHeights(size())
  addEventListener('resize', () => {
    const height = heightAt(size(), isWriting())
    const {dataset, style} = document.documentElement
    if (height) dataset.keyboard = height <= HIGHEST_BAR_PX ? 'bar' : 'keys'
    else delete dataset.keyboard
    style.setProperty('--keyboard', `${height}px`)
  })
}
