import {useEffect, useSyncExternalStore} from 'react'
import type {ChatApi} from '@/chat/api'
import {stayOpen} from './stayOpen'
import {useStill} from './still'

/** Over everything else, because text can be typed in many places, and each of them counts on it being kept. */
export const UnkeptNotice = ({chat: {drafts: {texts}}}: {chat: ChatApi}) => {
  const areKept = useSyncExternalStore(texts.subscribe, texts.areKept)
  useEffect(() => (areKept ? undefined : stayOpen({unsent: true})), [areKept])
  return useStill(areKept) ? null : (
    <aside className="banner sync-notice" role="alert">
      <span>What you’re writing isn’t kept on this device, which may be full. Send it or copy it before you close achat.</span>
    </aside>
  )
}
