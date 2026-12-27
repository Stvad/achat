/**
 * WebKit loses the way from a request's signal to the network once it tidies up memory: `fetch(new Request(url, {signal}))`
 * then goes on after its signal has fired. With the signal given to `fetch` itself, it ends. The engine only does the first,
 * and gives up a sync each time someone opens a chat.
 */
export const endWithSignal = (send: typeof fetch): typeof fetch => (input, init) =>
  send(input, input instanceof Request && !init?.signal ? {...init, signal: input.signal} : init)
