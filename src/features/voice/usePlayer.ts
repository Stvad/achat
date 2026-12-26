import {useCallback, useSyncExternalStore} from 'react'
import {useWholeChat} from '@/app/context'
import type {ChatApi} from '@/chat/api'
import {createPlayer, type Playback, type Player} from './player'

/** One for each sign-in, so nothing of one account is left for the next. */
const players = new WeakMap<ChatApi, Player>()

export const usePlayer = (): Player => {
  const chat = useWholeChat()
  if (!players.has(chat)) players.set(chat, createPlayer())
  return players.get(chat)!
}

export const usePlayback = (id: string): Playback => {
  const player = usePlayer()
  return useSyncExternalStore(player.subscribe, useCallback(() => player.of(id), [player, id]))
}
