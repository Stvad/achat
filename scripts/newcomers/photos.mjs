// Pictures for the phone's gallery, drawn when they're needed, so that none has to be kept here.
import {join} from 'node:path'
import {chromium} from 'playwright'

const sky = (from, to) => `<defs><linearGradient id="s" x2="0" y2="1"><stop stop-color="${from}"/><stop offset="1" stop-color="${to}"/></linearGradient></defs><rect width="1200" height="900" fill="url(#s)"/>`
const SCENES = {
  'lake.jpg': `${sky('#8ec5ff', '#fdf2d0')}<path d="M0 520L300 220L520 470L800 180L1200 540V900H0z" fill="#5a7d6a"/><rect y="600" width="1200" height="300" fill="#3f7fb0"/><path d="M200 700h300M600 760h340M340 820h200" stroke="#cfe6f5" stroke-width="8"/>`,
  'summit.jpg': `${sky('#4a90d9', '#dff1ff')}<path d="M0 900L600 180L1200 900z" fill="#777"/><path d="M600 180L720 324L640 360L600 310L540 372L480 324z" fill="#fff"/><path d="M600 180V60" stroke="#642" stroke-width="10"/><path d="M600 60h120l-40 35l40 35H600z" fill="#d33"/>`,
  'picnic.jpg': `${sky('#bfe3ff', '#eaf8d8')}<rect y="430" width="1200" height="470" fill="#7bb661"/><path d="M250 820L400 560H860L1010 820z" fill="#e33"/><path d="M325 690H935M480 560L400 820M630 560V820M780 560L860 820" stroke="#fff" stroke-width="16"/><circle cx="560" cy="650" r="55" fill="#f6d13a"/><circle cx="720" cy="670" r="42" fill="#c33"/>`,
  'parking ticket.jpg': `<rect width="1200" height="900" fill="#555"/><g transform="rotate(-6 600 450)"><rect x="350" y="90" width="500" height="720" fill="#fffbe8"/><g font-family="monospace" font-size="52" fill="#222"><text x="400" y="190">PARKING FINE</text><text x="400" y="330">Zone 4</text><text x="400" y="410">Tue 14:22</text><text x="400" y="560" font-size="80">25.00</text></g></g>`,
  'cat.jpg': `<rect width="1200" height="900" fill="#c9a27a"/><path d="M380 330L420 130L540 260H660L780 130L820 330z" fill="#444"/><circle cx="600" cy="430" r="240" fill="#444"/><circle cx="510" cy="400" r="42" fill="#cde04b"/><circle cx="690" cy="400" r="42" fill="#cde04b"/><rect x="502" y="365" width="16" height="70" fill="#111"/><rect x="682" y="365" width="16" height="70" fill="#111"/><path d="M570 490h60l-30 34z" fill="#e99"/><path d="M300 470l190 20M300 540l190-10M900 470l-190 20M900 540l-190-10" stroke="#ddd" stroke-width="6"/>`,
}

/** Gives `[{name, path}]`. Ann's cat is among them, for her to send. */
export const drawPhotos = async dir => {
  const browser = await chromium.launch()
  const page = await browser.newPage({viewport: {width: 1200, height: 900}})
  const photos = []
  for (const [name, scene] of Object.entries(SCENES)) {
    const path = join(dir, name)
    await page.setContent(`<style>body{margin:0}</style><svg width="1200" height="900">${scene}</svg>`)
    await page.screenshot({path, type: 'jpeg', quality: 85})
    photos.push({name, path})
  }
  await browser.close()
  return photos
}
