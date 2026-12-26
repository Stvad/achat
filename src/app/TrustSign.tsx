import type {Identity} from '@/chat/api'
import {useChatData} from './context'
import {verifyHref} from './route'
import './trust.css'

/** Characters that could pass for the sign itself. Everyone chooses their own name. */
const LOOK_ALIKES = /[\u2611\u2705\u2713\u2714\u{1F5F8}\u{1F5F9}\u{1FBB1}\uAA9C\u26E8\u{1F6E1}\u{1F50F}\u{1F511}\u{1F5DD}\u{1F510}\u{1F512}\u{1F530}\u{10102}\u237B\u221A]\u{FE0F}?/gu
/** For names beside a `TrustSign`. */
export const plainName = (name: string) => name.replace(LOOK_ALIKES, '').replace(/\s+/g, ' ').trim() || name.replace(LOOK_ALIKES, '·')

const wordsFor = ({trust, unconfirmed}: Identity): {text: string; warns: boolean} | null => {
  if (trust === 'changed') return {text: 'No longer verified', warns: true}
  if (trust !== 'verified') return null
  return unconfirmed.length > 0 ? {text: 'Verified, but signed in on an unconfirmed device', warns: true} : {text: 'Verified', warns: false}
}

const Shield = ({warns}: {warns: boolean}) => (
  <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 1.5 13.5 3.5v4c0 3.4-2.3 6-5.5 7-3.2-1-5.5-3.6-5.5-7v-4z" />{warns ? <path d="M8 4.8v3.6M8 10.7v.1" /> : <path d="m5.5 7.9 1.9 1.9 3.3-3.7" />}</svg>
)

/** Whether you've verified someone. Nothing where there's nothing to say, which is so for nearly everyone. Only
 *  the engine's word counts, so nobody can bring this about for themselves. */
export const TrustSign = ({personId, link = false}: {personId: string; link?: boolean}) => {
  const identity = useChatData(chat => chat.identities.of(personId), [personId])
  const words = identity && wordsFor(identity)
  if (!words) return null
  const sign = {className: 'verified-sign', 'data-warns': words.warns || undefined, title: words.text}
  return link ? <a {...sign} href={verifyHref(personId)} aria-label={words.text}><Shield warns={words.warns} /></a>
    : <span {...sign} role="img" aria-label={words.text}><Shield warns={words.warns} /></span>
}
