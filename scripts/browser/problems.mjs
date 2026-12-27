/**
 * WebKit reports some things as page errors even when the page handles them:
 * - a request cut off by going offline, which scenarios do on purpose. If the service worker made it, that's two errors.
 *   The list of emoji and their names are the only files loaded without anyone asking.
 * - a call of its cache, when the page is left or the storage process ends.
 * Playwright takes all up to a colon for the name. A promise that nobody handles in an open page is always named "Unhandled
 * Promise Rejection".
 */
const isHandled = ({name, message}) => /access control checks/.test(message)
  || (name === 'FetchEvent.respondWith received an error' && message === 'TypeError: Load failed')
  || (name === 'Cannot load http' && /\/assets\/(EmojiPicker|emoji|names)-[^/]+\.js\.$/.test(message))
  || name === 'Cache API operation failed'

/** What it adds to `problems` fails the scenario. A page without this can break unnoticed. */
export const notePageErrors = (page, problems) =>
  void page.on('pageerror', error => isHandled(error) || problems.push(`page error: ${error.message}`))
