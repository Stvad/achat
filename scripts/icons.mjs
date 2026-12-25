// Renders public/icon.svg to the PNG sizes phones ask for. Run after changing the icon.
import {readFileSync} from 'node:fs'
import {chromium} from 'playwright'

const svg = readFileSync('public/icon.svg', 'utf8')
const square = svg.replace('rx="112"', '') // iOS and Android cut their own corners
const icons = [
  ['icon-180.png', 180, square],
  ['icon-192.png', 192, svg],
  ['icon-512.png', 512, svg],
  ['icon-maskable-512.png', 512, square],
]
const browser = await chromium.launch()
for (const [name, size, source] of icons) {
  const page = await browser.newPage({viewport: {width: size, height: size}})
  await page.setContent(`<style>*{margin:0}svg{display:block;width:100vw;height:100vh}</style>${source}`)
  await page.screenshot({path: `public/${name}`, omitBackground: true})
}
await browser.close()
