// For `phone.network.between`: what a server says, or something on the way to it.

/** An answer in the server's place. */
export const answerTo = ({url}: Request, status: number, json: object = {}): Response =>
  Object.defineProperty(new Response(JSON.stringify(json), {status, headers: {'content-type': 'application/json'}}), 'url', {value: url}) // without it, the engine crashes
/** That it was asked too much. */
export const isBusy = (request: Request, more: {retry_after_ms?: number} = {}): Response => answerTo(request, 429, {errcode: 'M_LIMIT_EXCEEDED', error: 'Too many requests', ...more})
