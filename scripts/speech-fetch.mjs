#!/usr/bin/env node
// Puts the speech model in .local/speech/, which the dev server serves and a deploy uploads.
// Does nothing when it's there. The browser checks every file against the same hashes again.
import {existsSync, mkdirSync, readFileSync, renameSync, writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {sha256} from './engine-bundle.mjs'

/** The hash of the manifest, which holds the hashes of the rest. parakeet.wgsl accepts only this one. */
const MODEL = '11a359db3d050fd82b002c745b24a5280f3ff13a76834b548df671c95c786c65'
const SOURCE = `https://parakeet-wgsl-models.narcotic.sh/v1/fp16/${MODEL}`
export const SPEECH_DIR = `.local/speech/${MODEL}`
/** Where the app asks for it. */
export const SPEECH_PATH = `/speech/${MODEL}`

const fetchFile = async (name, hash) => {
  const path = join(SPEECH_DIR, name)
  if (existsSync(path) && sha256(path) === hash) return
  const response = await fetch(`${SOURCE}/${name}`)
  if (!response.ok) throw new Error(`${SOURCE}/${name} answered ${response.status}`)
  writeFileSync(`${path}.part`, Buffer.from(await response.arrayBuffer()))
  if (sha256(`${path}.part`) !== hash) throw new Error(`${name} isn’t the file it should be. Not using it.`)
  renameSync(`${path}.part`, path)
}

export const fetchSpeechModel = async () => {
  mkdirSync(SPEECH_DIR, {recursive: true})
  await fetchFile('manifest.json', MODEL)
  const {files} = JSON.parse(readFileSync(join(SPEECH_DIR, 'manifest.json'), 'utf8'))
  for (const {name, sha256: hash} of files) await fetchFile(name, hash)
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await fetchSpeechModel()
