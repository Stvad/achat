// Serves the built page with the headers of public/_headers, as Cloudflare does.
import {createReadStream, existsSync, readFileSync, statSync} from 'node:fs'
import {createServer} from 'node:http'
import {extname, join} from 'node:path'

const TYPES = {'.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.txt': 'text/plain'}

export const serve = async (folder, port = 0) => {
  const headers = Object.fromEntries(readFileSync(join(folder, '_headers'), 'utf8').trim().split('\n').slice(1).map(line => line.trim().split(/: (.*)/)))
  const server = createServer((request, response) => {
    const {pathname} = new URL(request.url, 'http://localhost')
    const file = join(folder, pathname === '/' ? 'index.html' : pathname)
    if (!existsSync(file) || !statSync(file).isFile()) return response.writeHead(404, headers).end()
    response.writeHead(200, {...headers, 'content-type': TYPES[extname(file)] ?? 'application/octet-stream'})
    createReadStream(file).pipe(response)
  })
  await new Promise(resolve => server.listen(port, '127.0.0.1', resolve))
  return {url: `http://localhost:${server.address().port}/`, stop: () => server.close()}
}
