const two = (number: number) => String.fromCharCode(number >> 8, number & 255)
/** The beginning of a JPEG of this size, and as many more bytes. `inside` stands in a part before that. */
export const jpeg = (width = 64, more = 600, height = width, inside = 'ab'): string =>
  btoa(`\xFF\xD8\xFF\xE0${two(inside.length + 2)}${inside}\xFF\xC0\0\x11\x08${two(height)}${two(width)}\x03${'x'.repeat(more)}`)
