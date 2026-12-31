// For all files of these tests: one homeserver, and achat's scripts, made once.
import type {TestProject} from 'vitest/node'
// @ts-expect-error A script without types.
import {startHomeserver} from '../scripts/homeserver.mjs'
import {type Bundles, makeBundles} from './bundle.ts'

declare module 'vitest' {
  export interface ProvidedContext {homeserver: string; bundles: Bundles}
}

export default async (project: TestProject) => {
  const [{url, stop}, bundles] = await Promise.all([startHomeserver(), makeBundles()])
  project.provide('homeserver', url)
  project.provide('bundles', bundles)
  return stop
}
