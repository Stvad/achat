// For all files of these tests: one homeserver, and achat's scripts, made once.
import type {TestProject} from 'vitest/node'
// @ts-expect-error A script without types.
import {startHomeserver} from '../scripts/homeserver.mjs'
import {type Bundles, makeBundles} from './bundle.ts'

declare module 'vitest' {
  export interface ProvidedContext {homeserver: string; socket: string; bundles: Bundles}
}

/** As the server of a bridge has to be set: it says in an invitation what the bridge says of the chat. */
const AS_A_BRIDGES = {room_prejoin_state: {additional_event_types: ['m.bridge']}}

export default async (project: TestProject) => {
  const [{url, socket, stop}, bundles] = await Promise.all([startHomeserver(AS_A_BRIDGES, {hasFile: true}), makeBundles()])
  project.provide('homeserver', url)
  project.provide('socket', socket)
  project.provide('bundles', bundles)
  return stop
}
