import type {ExtensionPicture} from './api'
import {hashOf} from './hash'

/** A picture at this address, as a message names it. Only its bytes have to be something. */
export const pictureOf = async (bytes: Uint8Array<ArrayBuffer>, address = 'mxc://one.example/picture', more: Partial<Pick<ExtensionPicture, 'caption' | 'isEarlier' | 'mimetype'>> = {}): Promise<ExtensionPicture> =>
  ({hash: await hashOf(bytes), size: bytes.length, url: address, w: 390, h: 844, mimetype: 'image/png', ...more})
