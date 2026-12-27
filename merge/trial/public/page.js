// Makes a passkey and uses it, and looks only here at what comes back.
const find = id => document.querySelector(`#${id}`)
const random = () => crypto.getRandomValues(new Uint8Array(32))
const [PRESENT_AND_VERIFIED, HASH] = [0x05, 32]

/** Whether the device says that it's for this address, and that somebody proved to be its owner. */
const isRight = async buffer => {
  const answer = new Uint8Array(buffer)
  const host = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(location.hostname)))
  return host.every((byte, i) => byte === answer[i]) && (answer[HASH] & PRESENT_AND_VERIFIED) === PRESENT_AND_VERIFIED
}

const on = (id, work) => {
  const button = find(id)
  const status = button.nextElementSibling
  button.addEventListener('click', async () => {
    status.textContent = ''
    button.disabled = true
    status.textContent = await work().catch(error => `✗ ${error.name}: ${error.message}`)
    button.disabled = false
  })
}

on('make', async () => {
  const {response} = await navigator.credentials.create({publicKey: {
    challenge: random(), rp: {id: location.hostname, name: 'A test for achat'},
    // As the real page names it, so that the real passkey takes this one's place on the device.
    user: {id: new TextEncoder().encode('owner'), name: 'Only a test', displayName: 'Only a test'},
    pubKeyCredParams: [{type: 'public-key', alg: -7}], authenticatorSelection: {residentKey: 'required', userVerification: 'required'}, attestation: 'none',
  }})
  return await isRight(response.getAuthenticatorData()) ? '✓ Made.' : '✗ Made, but not as it should be.'
})
on('use', async () => {
  const {response} = await navigator.credentials.get({publicKey: {challenge: random(), rpId: location.hostname, userVerification: 'required'}})
  return await isRight(response.authenticatorData) ? '✓ It works.' : '✗ It answered, but not as it should.'
})
on('close', async () => {
  close()
  await new Promise(resolve => setTimeout(resolve, 1000))
  return 'It can’t close itself here. Please close it as you’d close any page.'
})

const mode = ['fullscreen', 'standalone', 'minimal-ui', 'browser'].find(name => matchMedia(`(display-mode: ${name})`).matches)
find('about').textContent = `${location.hostname} · ${mode} · ${navigator.userAgent}`
