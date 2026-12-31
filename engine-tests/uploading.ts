// The browser's `XMLHttpRequest`, as far as achat uses it: to send files, because `fetch` can't say how much has gone out (src/engine/uploads.ts).

const CHUNK = 256 * 1024

/** The file in pieces, each taken only once there's room for it on the way. `out` hears how much is gone so far. */
const inPieces = (file: Blob, out: (sent: number) => void) => {
  let sent = 0
  return new ReadableStream<Uint8Array>({
    pull: async controller => {
      out(sent) // the piece before this one is on its way once the next is asked for
      if (sent === file.size) return controller.close()
      const piece = new Uint8Array(await file.slice(sent, sent + CHUNK).arrayBuffer())
      sent += piece.length
      controller.enqueue(piece)
    },
  }, {highWaterMark: 0})
}

/** `ask` sends a request as `fetch` does, and never answers once the page or worker has ended. */
export const createUploading = (ask: (request: Request) => Promise<Response>) => class {
  upload: {onprogress?: (event: {loaded: number}) => void; onload?: () => void} = {}
  onload?: () => void
  onerror?: () => void
  onabort?: () => void
  onloadend?: () => void
  responseType = ''
  status = 0
  statusText = ''
  responseURL = ''
  response: ArrayBuffer | null = null
  #to: [method: string, url: string] = ['', '']
  #headers = new Headers()
  #answered = new Headers()
  #stop = new AbortController()
  #isOver = false

  open(method: string, url: string) { this.#to = [method, url] }
  setRequestHeader(name: string, value: string) { this.#headers.set(name, value) }
  getAllResponseHeaders() { return [...this.#answered].map(([name, value]) => `${name}: ${value}\r\n`).join('') }
  abort() {
    this.#end(() => this.onabort?.())
    this.#stop.abort()
  }
  send(file: Blob) {
    const [method, url] = this.#to
    this.#headers.set('content-length', String(file.size)) // a browser says it by itself, and the server insists on it
    const body = inPieces(file, sent => {
      if (this.#isOver) return
      if (sent) this.upload.onprogress?.({loaded: sent})
      if (sent === file.size) this.upload.onload?.()
    })
    ask(new Request(url, {method, headers: this.#headers, body, duplex: 'half', signal: this.#stop.signal} as RequestInit)).then(async answer => {
      const response = await answer.arrayBuffer()
      this.#end(() => {
        Object.assign(this, {response, status: answer.status, statusText: answer.statusText, responseURL: answer.url})
        this.#answered = answer.headers
        this.onload?.()
      })
    }).catch(() => this.#end(() => this.onerror?.()))
  }
  #end(tell: () => void) {
    if (this.#isOver) return
    this.#isOver = true
    tell()
    this.onloadend?.()
  }
}
