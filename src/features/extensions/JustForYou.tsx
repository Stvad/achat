import {useExtensions, useStill} from '@/app/context'
import {screenHref} from '@/app/route'
import type {RoomExtension} from '@/chat/api'
import {isSameName} from '../../../shared/extension'
import {plainly} from '../whom'
import {OnlyHere} from './Own'
import {OFF, SCREEN, Theirs} from './Shown'
import {useIsIn} from './useCodes'

/** The person's own that are on in a chat, below the chat's. Not those that it has too: the page says there already what they have of them. */
export const JustForYou = ({roomId, carried}: {roomId: string; carried: readonly RoomExtension[]}) => {
  const {own} = useExtensions()
  const on = own.list().filter(({id, rooms}) => !OFF.includes(own.state(id).kind) && (rooms?.includes(roomId) ?? true))
  const isIn = useIsIn(roomId, on.length ? carried : [])
  const all = useStill(on.filter(({name}, i) => isIn?.(name) === false && on.findIndex(each => isSameName(each.name, name)) === i))
  return all.length > 0 && <>
    {all.map(({id, name}) => (
      <section key={id}>
        <h3>“<Theirs text={name} />”</h3>
        <div className="where">
          <p role="status">Just for you.</p>
          <a className="chip" href={screenHref(SCREEN)} aria-label={`Open “${plainly(name)}” in “Your extensions”`}>Open</a>
        </div>
      </section>
    ))}
    <OnlyHere />
  </>
}
