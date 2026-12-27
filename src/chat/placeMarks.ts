// A quick look at whether some of a video's bytes could say where it was taken, for `placeInFile.ts`. Nearly all of a
// video is pictures, and making text of them to search it takes several times as long.

/** Each pattern of `placeInFile.ts` has at least one of these in all that it finds. Letters are as programs write them. */
const MARKS = [
  'II*\0', 'MM\0*', // EXIF
  'itud', 'ITUD', 'geo:', 'GEO:', ':gps', ':Gps', ':GPS', // XMP
  'loci', '\xa9xyz', '@xyz', 'keys', // the boxes and lists in which videos have a place
  'gpmd', 'camm', 'rtmd', 'djmd', 'mett', 'RVMI', 'hdlr', 'keyd', // tracks
  'gps ', 'gps0', 'eGPS', 'GPSD', 'LIGO', 'RMC,', 'GGA,', 'NCTG', '8db4', // what cameras put elsewhere
]
/** Coordinates begin with up to six digits, and then a fraction or the next number. */
const LONGEST_START = '+485129.5'.length
const [PLUS, MINUS] = [0x2b, 0x2d]
/** The sign comes first, because dark grey that isn't compressed is nothing but digits. */
const isCoordinates = (bytes: Uint8Array, at: number) => (bytes[at] === PLUS || bytes[at] === MINUS) && /^[+-]\d{2,6}[.+-]\d/.test(String.fromCharCode(...bytes.subarray(at, at + LONGEST_START)))

const LENGTH = 4
const codes = (text: string) => Array.from(text, letter => letter.charCodeAt(0))
const DIGITS = codes('0123456789')
const AFTER_DIGITS = [...DIGITS, ...codes('.+-')]

/** For each byte, how much further the end of a mark can be at the earliest. Where one can end here, 0. */
const FURTHER = new Uint8Array(256).fill(LENGTH)
/** Whether a mark ends with these two bytes, which rules out nearly all that is left. */
const ENDS = new Uint8Array(2 ** 16)
const wordOf = (a: number, b: number, c: number, d: number) => (a << 24) | (b << 16) | (c << 8) | d
const WORDS = new Set(MARKS.map(mark => {
  const [a, b, c, d] = codes(mark)
  ;[a, b, c, d].forEach((code, i) => { FURTHER[code] = Math.min(FURTHER[code], LENGTH - 1 - i) })
  ENDS[(c << 8) | d] = 1
  return wordOf(a, b, c, d)
}))
AFTER_DIGITS.forEach(code => {
  FURTHER[code] = 0
  DIGITS.forEach(digit => { ENDS[(digit << 8) | code] = 1 })
})

/** False only if `placeInFile.ts` would find nothing in there, neither a place nor something to ask about. Except for names in a mix
 *  of large and small letters that no program writes. */
export const mayTellPlace = (bytes: Uint8Array): boolean => {
  for (let end = LENGTH - 1; end < bytes.length;) {
    const further = FURTHER[bytes[end]]
    if (further) end += further
    else {
      if (ENDS[(bytes[end - 1] << 8) | bytes[end]]
        && (WORDS.has(wordOf(bytes[end - 3], bytes[end - 2], bytes[end - 1], bytes[end])) || isCoordinates(bytes, end - 3))) return true
      end++
    }
  }
  return false
}
