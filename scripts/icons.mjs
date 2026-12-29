// Renders public/icon.svg to the PNG sizes phones ask for. Run after changing the icon.
import {readFileSync, writeFileSync} from 'node:fs'
import {chromium} from 'playwright'

const svg = readFileSync('public/icon.svg', 'utf8')
const square = svg.replace('rx="112"', '') // iOS and Android cut their own corners
// Android uses only the transparency of a notification's badge: the bubble, with the plus cut out of it.
const shapes = svg.match(/<path[^>]*>/g).join('').replace('#f6f4ef', '#fff').replace('#1f5c4d', '#000')
const badge = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="88 112 336 336"><mask id="bubble">${shapes}</mask><rect x="88" y="112" width="336" height="336" fill="#fff" mask="url(#bubble)"/></svg>`
const icons = [
  ['icon-180.png', 180, square],
  ['icon-192.png', 192, svg],
  ['icon-512.png', 512, svg],
  ['icon-maskable-512.png', 512, square],
  ['badge-96.png', 96, badge],
]
const browser = await chromium.launch()
for (const [name, size, source] of icons) {
  const page = await browser.newPage({viewport: {width: size, height: size}})
  await page.setContent(`<style>*{margin:0}svg{display:block;width:100vw;height:100vh}</style>${source}`)
  await page.screenshot({path: `public/${name}`, omitBackground: true})
}
await browser.close()

const inline = name => `'data:image/png;base64,${readFileSync(`public/${name}`, 'base64')}'`
writeFileSync('public/sw/pictures.js', `// Made by scripts/icons.mjs. The pictures of each notification (\`LOOK\` in public/sw.js).
self.pictures = {
  icon: ${inline('icon-192.png')},
  badge: ${inline('badge-96.png')},
}
`)
