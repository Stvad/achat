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
    const list = page.getByRole('dialog', {name: 'Size of the photo'})
    await list.waitFor()
    const all = await list.getByRole('button').allInnerTexts()
    step(`${name}: ${all.join(' | ')} | ${took} ms in ${browserName}`)
    await page.keyboard.press('Escape')
    await list.waitFor({state: 'detached'})
    await staging.getByRole('button', {name: 'Cancel'}).click()
    await staging.waitFor({state: 'hidden'})
  }
  const pixel = readFileSync(`${process.env.PHOTOS}/Google Pixel 2.jpg`).toString('base64')
  step(`parts: ${await page.evaluate(async base64 => {
    const blob = new Blob([Uint8Array.from(atob(base64), letter => letter.charCodeAt(0))], {type: 'image/jpeg'})
    const took = {}
    const time = async (name, act) => { const began = performance.now(); const made = await act(); took[name] = Math.round(performance.now() - began); return made }
    const bitmap = await time('decode', () => createImageBitmap(blob, {imageOrientation: 'from-image'}))
    const draw = (source, width, height, quality = 'high') => { const canvas = Object.assign(document.createElement('canvas'), {width, height}); const context = canvas.getContext('2d', {willReadFrequently: width === 16}); context.imageSmoothingQuality = quality; context.drawImage(source, 0, 0, width, height); return canvas }
    const large = await time('draw', () => draw(bitmap, bitmap.width, bitmap.height))
    await time('glance at the bitmap', () => draw(bitmap, 16, 16).getContext('2d').getImageData(0, 0, 16, 16))
    await time('glance at the canvas', () => draw(large, 16, 16).getContext('2d').getImageData(0, 0, 16, 16))
    await time('glance, medium', () => draw(large, 16, 16, 'medium').getContext('2d').getImageData(0, 0, 16, 16))
    await time('encode', () => new Promise(done => large.toBlob(done, 'image/jpeg', 0.8)))
    const small = await time('half', () => draw(large, 1536, 2048))
    await time('encode half', () => new Promise(done => small.toBlob(done, 'image/jpeg', 0.8)))
    return JSON.stringify(took)
  }, pixel)}`)
  // How far apart the quick looks are, and whether wide colours survive reading and drawing.
  for (const name of readdirSync(process.env.PHOTOS)) step(`${name}: off by ${await page.evaluate(async base64 => {
    const blob = new Blob([Uint8Array.from(atob(base64), letter => letter.charCodeAt(0))], {type: 'image/jpeg'})
    const draw = (source, width, height, quality) => { const canvas = Object.assign(document.createElement('canvas'), {width, height}); const context = canvas.getContext('2d', {willReadFrequently: width === 16}); context.imageSmoothingQuality = quality; context.drawImage(source, 0, 0, width, height); return canvas }
    const look = source => draw(source, 16, 16, 'medium').getContext('2d').getImageData(0, 0, 16, 16).data
    const off = (a, b) => { const [x, y] = [look(a), look(b)]; return (x.reduce((sum, level, i) => sum + Math.abs(level - y[i]), 0) / x.length).toFixed(1) }
    const bitmap = await createImageBitmap(blob, {imageOrientation: 'from-image'})
    const scale = most => Math.min(1, Math.sqrt(most / (bitmap.width * bitmap.height)))
    const sized = (source, by) => draw(source, Math.round(bitmap.width * by), Math.round(bitmap.height * by), 'high')
    const large = sized(bitmap, scale(4096 * 3072))
    return [off(bitmap, large), off(large, sized(large, scale(2048 * 1536)))].join(' and ')
  }, readFileSync(`${process.env.PHOTOS}/${name}`).toString('base64'))}`)
  step(`wide: ${await page.evaluate(async () => {
    const p3 = (width = 100) => { const canvas = Object.assign(document.createElement('canvas'), {width, height: width}); return [canvas, canvas.getContext('2d', {colorSpace: 'display-p3'})] }
    const [canvas, context] = p3()
    context.fillStyle = 'color(display-p3 1 0 0)'
    context.fillRect(0, 0, 100, 100)
    const read = context => [...context.getImageData(0, 0, 1, 1, {colorSpace: 'display-p3'}).data].slice(0, 3).join()
    const blob = await new Promise(done => canvas.toBlob(done, 'image/jpeg', 0.95))
    const drawn = source => { const [, context] = p3(1); context.drawImage(source, 0, 0, 1, 1); return read(context) }
    const image = Object.assign(new Image(), {src: URL.createObjectURL(blob)})
    await image.decode()
    return JSON.stringify({itself: read(context), canvas: drawn(canvas), bitmap: drawn(await createImageBitmap(blob)), plain: drawn(await createImageBitmap(blob, {colorSpaceConversion: 'none'})), image: drawn(image), bitmapOfImage: drawn(await createImageBitmap(image))})
  })}`)
}
