// For all files of these tests: the homeservers, and achat's scripts, made once.
import type {TestProject} from 'vitest/node'
// @ts-expect-error A script without types.
import {startHomeserver} from '../scripts/homeserver.mjs'
import {type Bundles, makeBundles} from './bundle.ts'

declare module 'vitest' {
  export interface ProvidedContext {homeservers: {url: string; socket: string}[]; bundles: Bundles}
}

/** Each does its work with the database one after the other, so with a single one the files wait for each other. */
const HOMESERVERS = 2
/** As the server of a bridge has to be set: it says in an invitation what the bridge says of the chat. */
const AS_A_BRIDGES = {room_prejoin_state: {additional_event_types: ['m.bridge']}}
/** Events that it also gives to those who come later (`calls.test.ts`). To all others it makes no difference. */
const WITH_STICKY = {experimental_features: {msc4354_enabled: true}}

export default async (project: TestProject) => {
  const [bundles, homeservers] = await Promise.all([makeBundles(), Promise.all(Array.from({length: HOMESERVERS}, () => startHomeserver({...AS_A_BRIDGES, ...WITH_STICKY}, {hasFile: true}) as Promise<{url: string; socket: string; stop(): void}>))])
  project.provide('homeservers', homeservers.map(({url, socket}) => ({url, socket})))
  project.provide('bundles', bundles)
  return () => homeservers.forEach(({stop}) => stop())
}
