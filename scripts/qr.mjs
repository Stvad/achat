// Draws a QR code in the terminal. macOS makes it, so it needs no package.
import {execFileSync} from 'node:child_process'

const QUIET = 4 // empty squares around it, without which phones don't find it

/** Prints a line of 0 and 1 for each row. The text comes in through the script's own input: others can see what a program was started with. */
const makeRows = text => execFileSync('/usr/bin/osascript', ['-l', 'JavaScript'], {encoding: 'utf8', stdio: ['pipe', 'pipe', 'ignore'], input: `
  ObjC.import('AppKit')
  ObjC.import('CoreImage')
  const filter = $.CIFilter.filterWithName('CIQRCodeGenerator')
  filter.setValueForKey($(${JSON.stringify(text)}).dataUsingEncoding($.NSUTF8StringEncoding), 'inputMessage')
  filter.setValueForKey('M', 'inputCorrectionLevel')
  const image = $.NSBitmapImageRep.alloc.initWithCIImage(filter.outputImage)
  const size = Number(image.pixelsWide)
  Array.from({length: size}, (_, y) => Array.from({length: size}, (_, x) => (image.colorAtXY(x, y).redComponent < 0.5 ? 1 : 0)).join('')).join('\\n')
`}).trim().split('\n')

/** Two rows in each line, black on white whatever the terminal's colors are. */
export const draw = rows => {
  const empty = '0'.repeat(rows[0].length + 2 * QUIET)
  const side = '0'.repeat(QUIET)
  const all = [...Array(QUIET).fill(empty), ...rows.map(row => side + row + side), ...Array(QUIET + rows.length % 2).fill(empty)]
  return Array.from({length: all.length / 2}, (_, i) => `\x1b[30;107m${[...all[2 * i]].map((top, x) => [[' ', '▄'], ['▀', '█']][top][all[2 * i + 1][x]]).join('')}\x1b[0m`).join('\n')
}

/** Null where that can't be done, as on another system. */
export const qrCode = text => {
  try {
    const rows = makeRows(text)
    return rows.length > 20 && rows.every(row => row.length === rows.length && /^[01]+$/.test(row)) ? draw(rows) : null
  } catch {
    return null
  }
}
