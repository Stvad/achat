import type {SigningKeysView} from './generated/protocol'

/** What the engine says of the account's signing keys on a device that has all of them, or none. */
export const signingKeys = (isHere: boolean): SigningKeysView => ({master: isHere, self_signing: isHere, user_signing: isHere})
