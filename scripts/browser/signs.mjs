/** The contrast of each small sign that shows with what's really drawn behind it, by where it is, such as `mine quote trust`. So it finds what's wrong or
 *  missing in `src/app/signs.css`, as far as such signs are on the page. It doesn't know of `opacity`. */
export const contrastOfSigns = page => page.evaluate(() => {
  const canvas = Object.assign(document.createElement('canvas'), {width: 1, height: 1}).getContext('2d', {willReadFrequently: true})
  const channelsOf = colour => {
    canvas.clearRect(0, 0, 1, 1)
    canvas.fillStyle = colour
    canvas.fillRect(0, 0, 1, 1)
    const [r, g, b, a] = canvas.getImageData(0, 0, 1, 1).data
    return {parts: [r, g, b], shows: a / 255}
  }
  const lightness = parts => parts.map(part => part / 255).map(part => (part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4)).reduce((sum, part, i) => sum + part * [0.2126, 0.7152, 0.0722][i], 0)
  const behind = element => {
    const {parts, shows} = channelsOf(getComputedStyle(element).backgroundColor)
    if (shows === 1 || !element.parentElement) return parts
    return behind(element.parentElement).map((part, i) => part * (1 - shows) + parts[i] * shows)
  }
  const found = {}
  for (const element of document.querySelectorAll('.trust, .trust-sign > svg, .quote-sign, .encryption, .verified-sign, .not-sent, .unsent-sign, .by-extension')) {
    if (!element.checkVisibility()) continue
    const {color, stroke} = getComputedStyle(element)
    const [dark, light] = [lightness(channelsOf(element instanceof SVGElement ? stroke : color).parts), lightness(behind(element))].sort((a, b) => a - b)
    const row = element.closest('.message')
    const where = [row && (row.matches('.mine') ? 'mine' : 'theirs'), !row && element.closest('.bar') && 'bar', element.closest('dialog') && 'sheet', element.closest('.quote') && 'quote']
    const what = element.closest('.trust-sign') ? 'trust-sign' : element.classList[0]
    const name = [...where, what].filter(Boolean).join(' ')
    found[name] = Math.min(found[name] ?? Infinity, (light + 0.05) / (dark + 0.05))
  }
  return found
})
