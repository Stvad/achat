import type {Message} from '@/chat/api'

/** What its sender says, which only decides whether opening it is offered. */
const saysPdf = ({filename, mime}: NonNullable<Message['attachment']>) => /\.pdf$/i.test(filename) || mime?.split(';')[0].trim().toLowerCase() === 'application/pdf'
/** Not on phones: how an installed achat opens a tab there wasn't tried (#471), and saving already offers other apps. */
export const canOpen = ({kind, attachment}: Message) =>
  kind === 'm.file' && !!attachment && saysPdf(attachment) && navigator.pdfViewerEnabled && !matchMedia('(pointer: coarse)').matches

/** Other viewers read it too when something stands before that. */
const isPdf = async (blob: Blob) => (await blob.slice(0, 1024).text()).includes('%PDF-')

/** Whether the tab still has nothing else in it. Its address can't be read once it's another site's. */
const isUnused = (tab: Window) => {
  try {
    return !tab.closed && tab.location.href === 'about:blank'
  } catch {
    return false
  }
}

/** The browser's viewer reads the address again to save, print or reload what it shows. */
const revokeOnceClosed = (tab: Window, url: string) => {
  const timer = setInterval(() => {
    if (!tab.closed) return
    clearInterval(timer)
    URL.revokeObjectURL(url)
  }, 5000)
}

/**
 * Shows a PDF in a tab of its own, with the browser's viewer. That tab has achat's origin, which holds the keys, so nothing a
 * sender says may choose how it's read: the type is always the one below, and with that no browser takes it for a page.
 * If one did, the tab would still have achat's Content-Security-Policy, which runs no scripts from in there.
 */
export const openPdf = async (load: () => Promise<Blob>) => {
  const tab = window.open('', '_blank') // before anything else, because browsers allow it only right after a tap
  if (!tab) throw new Error('Your browser didn’t let achat open a tab. You can save the file instead.')
  tab.opener = null
  tab.document.title = tab.document.body.textContent = 'Loading…'
  try {
    const blob = await load()
    if (!(await isPdf(blob))) throw new Error('This isn’t a PDF, though it’s called one. You can still save it.')
    if (!isUnused(tab)) return
    const url = URL.createObjectURL(new Blob([blob], {type: 'application/pdf'}))
    tab.location.replace(url)
    revokeOnceClosed(tab, url)
  } catch (error) {
    if (isUnused(tab)) tab.close()
    throw error
  }
}
