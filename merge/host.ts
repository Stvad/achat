// The page for merging at an address of its own (docs/decisions/0015-merging-with-a-passkey.md): a Worker that only
// passes on what it's asked. It asks only below `/merge/`, which achat's Worker answers itself (`run_worker_first`).
// Otherwise achat's own files would be at this address too, and whatever is here may ask for the passkeys.
interface Env {
  ACHAT: {fetch(request: Request): Promise<Response>}
}

export default {
  fetch: (request: Request, {ACHAT}: Env): Promise<Response> => {
    const url = new URL(request.url)
    url.pathname = `/merge${url.pathname}`
    return ACHAT.fetch(new Request(url, request))
  },
}
