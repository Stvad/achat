#!/usr/bin/env node
// Puts the speech model in .local/speech/, which the dev server serves and a deploy uploads.
// Does nothing when it's there. The browser checks every file against the same hashes again.
import {createHash} from 'node:crypto'
import {existsSync, mkdirSync, readFileSync, renameSync, writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {LOCAL} from './engine-bundle.mjs'

/** The hash of the manifest, which holds the hashes of the rest. parakeet.wgsl accepts only this one. */
export const SPEECH_MODEL = '11a359db3d050fd82b002c745b24a5280f3ff13a76834b548df671c95c786c65'
export const SPEECH_DIR = join(LOCAL, '..', 'speech', SPEECH_MODEL)
/** Where the app asks for it. */
export const SPEECH_PATH = `/speech/${SPEECH_MODEL}`
const SOURCE = `https://parakeet-wgsl-models.narcotic.sh/v1/fp16/${SPEECH_MODEL}/`
const AT_ONCE = 4

const sha256 = bytes => createHash('sha256').update(bytes).digest('hex')

const get = async (name, hash) => {
  const path = join(SPEECH_DIR, name)
  if (existsSync(path) && sha256(readFileSync(path)) === hash) return readFileSync(path)
  const response = await fetch(SOURCE + name)
  if (!response.ok) throw new Error(`${SOURCE}${name} answered ${response.status}`)
  const bytes = Buffer.from(await response.arrayBuffer())
  if (sha256(bytes) !== hash) throw new Error(`${name} isn’t the file it should be. Not using it.`)
  writeFileSync(`${path}.part`, bytes)
  renameSync(`${path}.part`, path)
  return bytes
}

export const fetchSpeechModel = async () => {
  mkdirSync(SPEECH_DIR, {recursive: true})
  const {files} = JSON.parse(await get('manifest.json', SPEECH_MODEL))
  await Promise.all(Array.from({length: AT_ONCE}, async () => {
    for (let next = files.shift(); next; next = files.shift()) await get(next.name, next.sha256)
  }))
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await fetchSpeechModel()
