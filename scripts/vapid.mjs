#!/usr/bin/env node
// Makes the key pair that identifies this server to push services. Run once: phones subscribe
// to one public key, so replacing the pair ends every subscription.
import {existsSync, writeFileSync} from 'node:fs'
import {createVapidKey, vapidPublicKey} from '../worker/webpush.ts'

const FILE = '.vapid-private-key'
if (existsSync(FILE)) {
  console.error(`${FILE} already exists. Delete it first if you really want a new pair.`)
  process.exit(1)
}
const key = await createVapidKey()
writeFileSync(FILE, JSON.stringify(key), {mode: 0o600, flag: 'wx'})
console.log(`Public key: ${vapidPublicKey(key)}
The private key is in ${FILE}, which git ignores. Give it to Cloudflare, then delete it:
  pnpm exec wrangler secret put VAPID_PRIVATE_KEY < ${FILE}`)
