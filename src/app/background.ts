import type {ChatApi} from '@/chat/api'
import {backgroundFacet, type BackgroundWork} from './extensionPoints'
import type {Layers} from './extensions/layers'

const attempt = (act: () => void) => {
  try {
    act()
  } catch (error) {
    console.warn('A feature’s work in the background failed', error)
  }
}

/** Keeps all of it going, also what extensions bring later or take away. One that fails doesn't stop the others.
 *  Returns what ends it. */
export const followBackground = (layers: Pick<Layers, 'read' | 'subscribe'>, chat: ChatApi): (() => void) => {
  const running = new Map<BackgroundWork, () => void>()
  const end = (work: BackgroundWork) => {
    attempt(running.get(work)!)
    running.delete(work)
  }
  const follow = () => {
    const wanted = layers.read(backgroundFacet)
    for (const work of [...running.keys()]) if (!wanted.includes(work)) end(work)
    for (const work of wanted) {
      if (running.has(work)) continue
      running.set(work, () => {})
      attempt(() => running.set(work, work.start(chat, layers)))
    }
  }
  follow()
  const stop = layers.subscribe(follow)
  return () => {
    stop()
    for (const work of [...running.keys()]) end(work)
  }
}
