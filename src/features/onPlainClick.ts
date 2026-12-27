import type {MouseEvent} from 'react'

/** For a link that does something: with ⌘, Ctrl or Shift, the browser opens its address elsewhere, as with any other. */
export const onPlainClick = (act: () => void) => (event: MouseEvent) => {
  if (event.metaKey || event.ctrlKey || event.shiftKey) return
  event.preventDefault()
  act()
}
