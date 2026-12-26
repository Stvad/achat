#!/usr/bin/env node
// Puts the speech model in .local/speech/, which the dev server serves and a deploy uploads.
// Does nothing when it's there. The browser checks every file against the same hashes again.
import {readFileSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import {obtain} from '../deploy/upload.mjs'

/** The hash of the manifest, which holds the hashes of the rest. parakeet.wgsl accepts only this one. */
const MODEL = '11a359db3d050fd82b002c745b24a5280f3ff13a76834b548df671c95c786c65'
const SOURCE = `https://parakeet-wgsl-models.narcotic.sh/v1/fp16/${MODEL}`
export const SPEECH_DIR = `.local/speech/${MODEL}`
/** Where the app asks for it. */
export const SPEECH_PATH = `/speech/${MODEL}`

const describe = (name, sha256) => ({path: `speech/${MODEL}/${name}`, url: `${SOURCE}/${name}`, sha256})
const fetchFile = file => obtain(file, [file.url])

/** All its files, for a deploy. Only fetches the manifest, which names the rest. */
export const listSpeechModel = async () => {
  const manifest = describe('manifest.json', MODEL)
  const {files} = JSON.parse(readFileSync(await fetchFile(manifest), 'utf8'))
  return [manifest, ...files.map(({name, sha256}) => describe(name, sha256))]
}

export const fetchSpeechModel = async () => {
  for (const file of await listSpeechModel()) await fetchFile(file)
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await fetchSpeechModel()
