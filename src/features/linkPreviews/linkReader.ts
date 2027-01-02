// The one part of achat that may ask other addresses than the Matrix server, with a policy of its own for that (public/_headers). So it has no
// part in anything else: it gets an address, and gives back a few words and a small picture (docs/decisions/0035-previews-of-links-you-send.md).
import {readLink, type Asked, type Told} from './reader'

const tell = (told: Told) => postMessage(told, {transfer: typeof told === 'object' && 'picture' in told ? [told.picture] : []})
onmessage = ({data}: MessageEvent<Asked>) => {
  readLink(data, tell).catch(() => {}).finally(() => tell('done')) // without a word: the link stays as it is
}
tell('ready')
