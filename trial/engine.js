// A trial for issue #24, not part of achat: the other way, the whole engine in the service worker, to see how long it takes. After trial/glue.js,
// which is the engine's own script made classic (scripts/browser/trialWorker.mjs). It writes to the key store, as an engine does.
{
  const answer = request => new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
  const inSession = async (mode, act) => {
    const database = await answer(indexedDB.open('achat-session'))
    try {
      return await answer(act(database.transaction('session', mode, {durability: 'strict'}).objectStore('session')))
    } finally {
      database.close()
    }
  }
  let ready
  self.engineOnce = ({file, push}) => navigator.locks.request('achat-engine', {ifAvailable: true}, async lock => {
    if (!lock) return {why: 'achat is open'}
    const [started, times] = [performance.now(), {}]
    const mark = name => { times[name] = Math.round(performance.now() - started) }
    const isWarm = !!ready
    ready ??= caches.match(file).then(kept => self.engineGlue.init({module_or_path: kept ?? fetch(file)}))
    await ready
    mark('engine loaded')
    const core = new self.engineGlue.SableCore('achat', async () => await inSession('readonly', store => store.get('current')) ?? null,
      bytes => { const copy = Uint8Array.from(bytes); return inSession('readwrite', store => store.put(copy, 'current')) }, () => inSession('readwrite', store => store.delete('current')), true)
    core.subscribeEvents(() => {})
    await core.call('session.restore', '{}')
    mark('restored')
    let message
    while (!(message = await self.decryptMessage(push)) && performance.now() - started < 60_000) await new Promise(resolve => setTimeout(resolve, 10))
    mark('read')
    await core.shutdown()
    mark('stopped')
    return {text: message?.content.body, isWarm, times}
  })
  self.addEventListener('message', event => {
    if (!event.data?.engineOnce) return
    event.waitUntil(self.engineOnce(event.data.engineOnce).catch(error => ({why: `failed: ${error?.name} ${error?.message ?? error}`})).then(result => event.ports[0].postMessage(result)))
  })
}
