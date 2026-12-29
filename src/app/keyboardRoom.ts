/** More than the bar an iPad shows over a page while a real keyboard is connected, and less than any keyboard on the screen. */
const HIGHEST_BAR_PX = 100

interface Size { width: number; height: number; /** Which a keyboard doesn't change. */ windowHeight: number }

/** How much of the page a keyboard takes, from each size the page gets and whether somebody is writing then. */
export const keyboardHeights = (start: Size) => {
  let whole = start
  return (now: Size, isWriting: boolean): number => {
    if (!isWriting || now.width !== whole.width || now.windowHeight !== whole.windowHeight || now.height > whole.height) whole = now
    return whole.height - now.height
  }
}

const size = (): Size => ({width: innerWidth, height: document.documentElement.clientHeight, windowHeight: outerHeight})
const isWriting = () => !!document.activeElement?.matches('input, textarea, [contenteditable]')
/** An iPad can say that it's a Mac. */
const isIPhoneOrIPad = () => /iPhone|iPad/.test(navigator.platform) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)

/** In a tab, Safari's own bars take as much, and would be taken for the keyboard's. */
const isInstalled = () => matchMedia('(display-mode: standalone)').matches || (navigator as {standalone?: boolean}).standalone === true

/** Tells the stylesheet how much of the page a keyboard takes. Since Safari 27.3 the page gets lower for it, also for the bar of a
 *  real keyboard, and the safe area below is still reported then. */
export const makeRoomForKeyboard = () => {
  if (!isIPhoneOrIPad()) return
  const heightAt = keyboardHeights(size())
  // Not `resize`: WebKit can send that before `clientHeight` has changed, and then says nothing more.
  new ResizeObserver(() => {
    const height = heightAt(size(), isWriting())
    const {dataset, style} = document.documentElement
    if (height) dataset.keyboard = height <= HIGHEST_BAR_PX && isInstalled() ? 'bar' : 'keys'
    else delete dataset.keyboard
    style.setProperty('--keyboard', `${height}px`)
  }).observe(document.documentElement) // as high as the page
}
