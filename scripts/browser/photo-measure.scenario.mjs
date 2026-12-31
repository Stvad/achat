// Only for measuring, never for main.
import {readdirSync, readFileSync} from 'node:fs'
import {chooseFiles, openRoom, until} from './fixture.mjs'
export const run = async ({browserName, page, app, signIn, unlock, step}) => {
  await page.goto(app)
  await signIn()
  await unlock()
  await openRoom(page, /Secret plans/)
  const staging = page.getByRole('dialog', {name: 'Send files'})
  const size = staging.getByRole('button', {name: /^Size of the photo/})
  for (const name of readdirSync(process.env.PHOTOS)) {
    const buffer = readFileSync(`${process.env.PHOTOS}/${name}`)
    await chooseFiles(page, [{name, mimeType: 'image/jpeg', buffer}])
    const began = performance.now()
    await until('it to be made', () => size.count(), 25_000)
    const took = Math.round(performance.now() - began)
    await size.click()
    const all = await page.getByRole('dialog', {name: 'Size of the photo'}).getByRole('button').allInnerTexts()
    step(`${name}: ${all.join(' | ')} | ${took} ms in ${browserName}`)
    await page.keyboard.press('Escape')
    await staging.getByRole('button', {name: 'Cancel'}).click()
    await staging.waitFor({state: 'hidden'})
  }
  // Wide colours: does this browser write them?
  step(`wide: ${await page.evaluate(async () => {
    const canvas = Object.assign(document.createElement('canvas'), {width: 100, height: 100})
    const context = canvas.getContext('2d', {colorSpace: 'display-p3'})
    context.fillStyle = 'color(display-p3 1 0 0)'
    context.fillRect(0, 0, 100, 100)
    const blob = await new Promise(done => canvas.toBlob(done, 'image/jpeg', 0.95))
    const text = new TextDecoder('latin1').decode(await blob.arrayBuffer())
    const bitmap = await createImageBitmap(blob)
    const again = Object.assign(document.createElement('canvas'), {width: 1, height: 1}).getContext('2d', {colorSpace: 'display-p3'})
    again.drawImage(bitmap, 0, 0)
    return JSON.stringify([context.getContextAttributes().colorSpace, text.includes('ICC_PROFILE'), /P\0?3/.test(text), [...again.getImageData(0, 0, 1, 1, {colorSpace: 'display-p3'}).data]])
  })}`)
}
