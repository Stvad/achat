// Takes the pictures that a browser shows when it asks whether to install achat (`screenshots` in public/manifest.webmanifest).
// Everybody in them is invented (scripts/browser/stage/story.mjs). Run it after the look of achat has changed much:
//   pnpm build && node scripts/manifest-pictures.mjs
import {spawn} from 'node:child_process'
import {fileURLToPath} from 'node:url'

const FOLDER = fileURLToPath(new URL('../public/', import.meta.url))
/** Runs on the stage. Without the lines above the list, which are for somebody who has just signed in. */
const STEP = `
const save = (page, name) => page.screenshot({path: ${JSON.stringify(FOLDER)} + name + '.jpg', type: 'jpeg', quality: 80, animations: 'disabled'})
for (const page of [phone, computer]) {
  await page.emulateMedia({colorScheme: 'light'})
  for (const line of await page.locator('.banner').all()) await line.evaluate(element => { element.hidden = true; element.style.display = 'none' })
}
await ada.leave(rooms.invite)
await phone.getByText('You’re invited').waitFor({state: 'detached'})
await phone.getByRole('link', {name: /Lake weekend/}).first().waitFor()
await save(phone, 'screenshot-list')
await send('ada', 'lake', 'Oh, that sky. And yes, my stove still works!')
for (const [page, name] of [[phone, 'screenshot-chat'], [computer, 'screenshot-wide']]) {
  await go(page, /Lake weekend/)
  await page.mouse.move(700, 5) // or the room under the pointer looks different
  await page.locator('.timeline').getByText('my stove still works').waitFor()
  await page.waitForFunction(() => [...document.querySelectorAll('.timeline .message')].some(message => [...message.querySelectorAll('.bubble img')].some(image => image.naturalWidth > 600)))
  await save(page, name)
}
`

const stage = spawn(process.execPath, ['scripts/browser/stage.mjs', 'manifest'], {stdio: ['ignore', 'pipe', 'inherit']})
let said = ''
const address = await new Promise((resolve, reject) => {
  stage.stdout.on('data', data => {
    const [, found] = /READY (\S+)/.exec(said += data) ?? []
    if (found) resolve(found)
  })
  stage.on('exit', () => reject(new Error('The stage didn’t start.')))
})
const send = async body => (await fetch(address, {method: 'POST', body})).text()
const answer = await send(STEP)
await send('stop')
if (answer.trim()) {
  console.error(answer)
  process.exit(1)
}
