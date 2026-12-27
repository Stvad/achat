import {useEffect, useState} from 'react'
import {useChat, useDraft} from '@/app/context'
import type {Mention} from '@/chat/api'
import './tellsEveryone.css'

const KNOWN_WITHIN_MS = 2000
/** Nothing if it fails or takes too long. */
const ifKnown = <T,>(answer: Promise<T>): Promise<T | undefined> => Promise.race([
  answer.catch((error: unknown) => {
    console.warn('Whom @room tells isn’t known', error)
    return undefined
  }),
  new Promise<undefined>(resolve => { setTimeout(resolve, KNOWN_WITHIN_MS) }),
])

/** Says before it's sent that a text tells everyone, and how many that is. `before` is what the message said
 *  so far, when it's one that's being changed: whoever was told isn't told again. */
export const TellsEveryone = ({roomId, text, mentions = [], before = ''}: {roomId: string; text: string; mentions?: readonly Mention[]; before?: string}) => {
  const chat = useChat()
  const {mentionsEveryone} = chat.roomSettings
  /** Null where it tells nobody, or no more than any message does. */
  const [notice, setNotice] = useState<string | null>(null)
  const isNew = mentionsEveryone({body: text, mentions}) && !mentionsEveryone({body: before})
  useEffect(() => {
    if (!isNew) return
    let latest = 0
    const count = async () => {
      const mine = ++latest
      const [people, may] = await Promise.all([ifKnown(chat.people.inRoom(roomId)), ifKnown(chat.roomSettings.mayMentionEveryone(roomId))])
      if (mine !== latest) return
      const others = people?.filter(({me, invited}) => !me && !invited).length
      // What isn't known is no reason to keep quiet.
      if (may === false || (others !== undefined && others < 2)) setNotice(null)
      else setNotice(others === undefined ? '@room notifies everyone here.' : `@room notifies all ${others} others here.`)
    }
    void count()
    const stop = chat.people.watch(roomId, () => void count())
    return () => {
      latest++
      stop()
      setNotice(null)
    }
  }, [chat, roomId, isNew])
  return isNew && notice && <p className="tells-everyone" role="status">{notice}</p>
}

export const DraftTellsEveryone = ({roomId}: {roomId: string}) => {
  const {text, mentions, mode} = useDraft(roomId)
  return <TellsEveryone roomId={roomId} text={text} mentions={mentions} before={mode?.text} />
}
