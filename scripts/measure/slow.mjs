// Makes a browser and its connection about as slow as a phone's, the same way for Chromium and WebKit.
import {spawn} from 'node:child_process'
import {connect, createServer} from 'node:net'

/** Passes connections on to `target`, and once `slow` is set, with these limits shared by all of them. */
export const slowNetwork = async (port, target, {roundTripMs = 150, downKbps = 1600, upKbps = 750} = {}) => {
  const network = {url: `http://localhost:${port}`, slow: false, target, received: 0, stop: () => server.close()}
  /** One way through the network. */
  const lane = kbps => {
    let freeAt = 0
    return (from, to) => {
      let last = Promise.resolve() // so that nothing overtakes, also when `slow` changes meanwhile
      const later = (at, act) => {
        const wait = new Promise(resolve => (at > performance.now() ? setTimeout(resolve, at - performance.now()) : resolve()))
        last = last.then(() => wait).then(act)
      }
      from.on('data', data => {
        if (from.isDown) network.received += data.length
        if (!network.slow) return later(0, () => to.writable && to.write(data))
        freeAt = Math.max(performance.now(), freeAt) + data.length * 8 / kbps
        from.pause()
        setTimeout(() => from.resume(), freeAt - performance.now()) // the next part waits for its turn, not for this one's way
        later(freeAt + roundTripMs / 2, () => to.writable && to.write(data))
      }).on('end', () => later(0, () => to.end()))
    }
  }
  const [up, down] = [lane(upKbps), lane(downKbps)]
  const server = createServer(near => {
    const {hostname, port: at} = new URL(network.target)
    const far = connect(Number(at), hostname)
    far.isDown = true
    for (const [one, other] of [[near, far], [far, near]]) one.on('error', () => other.destroy()).on('close', () => setTimeout(() => other.destroy(), 1000))
    up(near, far)
    down(far, near)
  })
  await new Promise((resolve, reject) => server.once('error', reject).listen(port, 'localhost', resolve))
  return network
}

/** Lets all of a browser's processes run only a part of the time, in steps too short to see. DevTools does the
 *  same, but only in Chromium and not for workers, where our engine is. Not the process that draws in place
 *  of a graphics chip, which a phone has. */
const PAUSE = `
import os, signal, subprocess, sys, threading, time
marker, factor = sys.argv[1], float(sys.argv[2])
RUN = 0.002
def family():
    rows = [line.split(None, 2) for line in subprocess.run(['ps', '-axww', '-o', 'pid=,ppid=,args='], capture_output=True, text=True).stdout.splitlines()]
    me = str(os.getpid()) # the marker is in our own command too
    rows = [row for row in rows if len(row) == 3 and me not in row[:2]]
    found = {pid for pid, _, args in rows if marker in args}
    while True:
        more = {row[0] for row in rows if row[1] in found} - found
        if not more: break
        found |= more
    return [int(row[0]) for row in rows if row[0] in found and '--type=gpu-process' not in row[2]]
def tell(pids, what):
    for pid in pids:
        try: os.kill(pid, what)
        except ProcessLookupError: pass
ended = threading.Event()
def follow():
    while os.read(0, 4096): pass
    ended.set()
threading.Thread(target=follow, daemon=True).start()
pids = []
def look():
    global pids
    while not ended.is_set():
        pids = family()
        ended.wait(1)
threading.Thread(target=look, daemon=True).start()
try:
    while not ended.is_set():
        now = pids
        tell(now, signal.SIGSTOP)
        time.sleep(RUN * (factor - 1))
        tell(now, signal.SIGCONT)
        time.sleep(RUN)
finally:
    tell({*pids, *family()}, signal.SIGCONT)
`
/** `marker` is in the command that started the browser, such as the folder of its profile. Returns a function that ends it. */
export const slowProcessor = (marker, factor) => {
  // Detached, so that whatever ends us with all our processes doesn't leave the browser stopped. It ends when its input does.
  const child = spawn('python3', ['-c', PAUSE, marker, String(factor)], {stdio: ['pipe', 'inherit', 'inherit'], detached: true})
  const ended = new Promise(resolve => child.once('exit', resolve))
  return () => {
    child.stdin.end()
    return ended
  }
}
