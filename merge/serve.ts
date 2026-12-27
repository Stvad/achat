// The page for merging. It has an address of its own (host.ts), where nothing of the app is.
import {knock, type Door} from './door'

/** What the build puts beside the app (vite.config.ts). The page isn't called .html, so that it can't be
 *  confused with the app's own page. */
const FILES = {'page.txt': 'text/html', 'page.js': 'text/javascript', 'page.css': 'text/css'} as const

/** The window has no part in any other: none can show it in a frame, or steer it after opening it. It opens at the top, whatever a link says. */
export const HEADERS = {
  'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; form-action 'none'; frame-ancestors 'none'; base-uri 'none'; require-trusted-types-for 'script'; trusted-types 'none'",
  'Cross-Origin-Opener-Policy': 'same-origin', 'Document-Policy': 'force-load-at-top',
  'Permissions-Policy': 'publickey-credentials-get=(self), publickey-credentials-create=(self), camera=(), geolocation=(), microphone=()',
  'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'Cache-Control': 'no-store',
}

const answer = (status: number, body: BodyInit | null = null, type = 'application/json') => new Response(body, {status, headers: {...HEADERS, 'Content-Type': `${type}; charset=utf-8`}})

/** `path`: what comes after the page's address. `assets`: what the build made. */
export const serve = async (door: Door, path: string, request: Request, assets: {fetch(url: string): Promise<Response>}): Promise<Response> => {
  if (request.method !== 'GET') {
    const {status, body} = await knock(door, path, request)
    return answer(status, body && JSON.stringify(body))
  }
  const file = path === 'page.js' || path === 'page.css' ? path : /^(\d+|devices|add)$/.test(path) ? 'page.txt' : null
  if (!file) return answer(404)
  const found = await assets.fetch(`https://achat/merge/${file}`)
  const isThere = found.ok && !found.headers.get('content-type')?.startsWith('text/html')
  return isThere ? answer(200, found.body, FILES[file]) : answer(503)
}
