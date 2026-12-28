// A trial for issue #24, not part of achat: what the service worker would do with a push whose key isn't here, and a way to ask it from a test.
{
  /** `{text}`, or `{why}` there's none. `times` says when each part was done, in ms. */
  self.readClosed = async ({roomId, sender, content}) => {
    const started = performance.now()
    const times = {}
    const mark = name => { times[name] = Math.round(performance.now() - started) }
    const known = await self.decryptMessage({roomId, sender, content})
    mark('looked')
    if (known !== undefined) return {text: known?.content.body, why: known ? 'the key was here' : 'not sure whose it is', times}
    let login = await self.borrowLogin()
    mark('login')
    const peek = () => self.peekKey({...login, roomId, sessionId: content.session_id, sender})
    if (login.why) return {why: login.why, times}
    let found = await peek()
    if (found.why === 'status 401') {
      login = await self.borrowLogin({refused: login.token})
      mark('renewed')
      if (login.why) return {why: login.why, times}
      found = await peek()
    }
    mark('peeked')
    if (!found.session) return {...found, times}
    const said = await self.openMegolm(found.session, content.ciphertext)
    mark('read')
    return said.room_id === roomId ? {text: said.content.body, times} : {why: 'another room', times}
  }
  self.addEventListener('message', event => {
    const {trial} = event.data ?? {}
    if (!trial) return
    event.waitUntil(self.readClosed(trial).catch(error => ({why: `failed: ${error?.name} ${error?.message}`})).then(result => event.ports[0].postMessage(result)))
  })
}
