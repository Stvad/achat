// A blob: URL has this app's origin, so a file whose sender calls it text/html or SVG could
// run script here if opened. Only passive types keep their declared type.
const PASSIVE_TYPE = /^(image\/(png|jpeg|gif|webp|avif|heic)|audio\/[\w.+-]+|video\/[\w.+-]+)$/
export const safeMimeType = (type: string | null | undefined): string => {
  const bare = type?.split(';')[0].trim().toLowerCase() ?? ''
  return PASSIVE_TYPE.test(bare) ? bare : 'application/octet-stream'
}
