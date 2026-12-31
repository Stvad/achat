const two = (side: number) => String.fromCharCode(side >> 8, side & 255)
/** The beginning of a JPEG of this size, and as many more bytes. */
export const jpeg = (width = 64, more = 600, height = width): string => btoa(`\xFF\xD8\xFF\xE0\0\x04ab\xFF\xC0\0\x11\x08${two(height)}${two(width)}\x03${'x'.repeat(more)}`)
