import {useEffect, useState} from 'react'
import {useChat, useDraft} from '@/app/context'
import type {Mention} from '@/chat/api'
import './tellsEveryone.css'

/** Says before it's sent that a text tells everyone, and how many that is. `before` is what the message said
 *  so far, when it's one that's being changed: whoever was told isn't told again. */
export const TellsEveryone = ({roomId, text, mentions = [], before = ''}: {roomId: string; text: string; mentions?: readonly Mention[]; before?: string}) => {
  const chat = useChat()
  const {mentionsEveryone} = chat.roomSettings
  const [others, setOthers] = useState(0)
  const isNew = mentionsEveryone({body: text, mentions}) && !mentionsEveryone({body: before})
  useEffect(() => {
    if (!isNew) return
    let isShown = true
    Promise.all([chat.people.inRoom(roomId), chat.roomSettings.mayMentionEveryone(roomId)]).then(([people, may]) => {
      if (isShown) setOthers(may ? people.filter(({me, invited}) => !me && !invited).length : 0)
    }).catch(error => console.warn('Whom @room tells isn’t known', error))
    return () => {
      isShown = false
      setOthers(0)
    }
  }, [chat, roomId, isNew])
  // With one other person, every message does.
  return isNew && others > 1 && <p className="tells-everyone" role="status">@room notifies all {others} others here.</p>
}

export const DraftTellsEveryone = ({roomId}: {roomId: string}) => {
  const {text, mentions, mode} = useDraft(roomId)
  return <TellsEveryone roomId={roomId} text={text} mentions={mentions} before={mode?.text} />
}
