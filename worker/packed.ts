/** The engine, which Cloudflare takes only compressed (docs/decisions/0034-the-engine-compressed.md). */
const PACKED = /^\/assets\/sable_wasm_bg-[\w-]+\.wasm$/
export const isPacked = (pathname: string) => PACKED.test(pathname)

/** Under its usual address and as what it is, so that the browser unpacks it while it comes in, and nobody else has to know. */
export const sendPacked = async (request: Request, files: {fetch: (request: Request) => Promise<Response>}): Promise<Response> => {
  const address = new URL(request.url)
  address.pathname += '.br'
  const {ok, status, headers: own, body} = await files.fetch(new Request(address, request))
  const headers = new Headers(own)
  if (!ok && status !== 304) return new Response(body, {status, headers})
  headers.set('Content-Type', 'application/wasm')
  headers.set('Content-Encoding', 'br')
  // Or Cloudflare would compress it once more. Whoever makes another response of this one has to say it again.
  return new Response(body, {status, headers, encodeBody: 'manual'} as ResponseInit)
}
