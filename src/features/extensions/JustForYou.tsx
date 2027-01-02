import {useExtensions, useStill} from '@/app/context'
import {screenHref} from '@/app/route'
import {dropSecondTap, useSettled} from '@/app/settled'
import type {RoomExtension} from '@/chat/api'
import {isSameName} from '../../../shared/extension'
import {listed} from '../listed'
import {useAttempt} from '../useAttempt'
import {plainly} from '../whom'
import {OnlyHere, troubleIn} from './Own'
import {OFF, SCREEN, Theirs} from './Shown'
import * as texts from './texts'
import {useIsIn} from './useCodes'

/** The person's own that are on in a chat, below the chat's. Not those that it has too: the page says there already what they have of them. */
export const JustForYou = ({roomId, carried}: {roomId: string; carried: readonly RoomExtension[]}) => {
  const {own} = useExtensions()
  const {error, attempt} = useAttempt()
  const settled = useSettled<HTMLElement>() // the next one comes under the finger
  const on = own.list().map(each => ({...each, kind: own.state(each.id).kind})).filter(({kind, rooms}) => !OFF.includes(kind) && (rooms?.includes(roomId) ?? true))
  const isIn = useIsIn(roomId, on.length ? carried : [])
  const all = useStill(on.filter(({name}, i) => isIn?.(name) === false && on.findIndex(each => isSameName(each.name, name)) === i).map(({id, name}) => {
    const its = on.filter(each => isSameName(each.name, name))
    return {id, name, isInAll: its.some(({rooms}) => !rooms), trouble: troubleIn(its)}
  }))
  /** One that doesn't work where it's on says so, on a line of its own. */
  const isQuiet = ({isInAll, trouble}: typeof all[number]) => isInAll && !trouble
  const [inAll, lines] = [all.filter(isQuiet), all.filter(each => !isQuiet(each))]
  return all.length > 0 && <>
    <section className="just-for-you" {...settled}>
      {lines.length > 0 && <h3>{texts.justForYouHere}</h3>}
      {lines.map(({id, name, isInAll, trouble}) => (
        <div key={id} className="where">
          <p>“<Theirs text={name} />”{(isInAll || trouble) && <small>{isInAll && `${texts.onInEveryChat} `}{trouble}</small>}</p>
          <div className="choices">
            {!isInAll && <button className="chip" aria-label={texts.turnOneOffHere(plainly(name))} onClick={event => {
              dropSecondTap(event)
              void attempt(async () => own.leave(roomId, name))
            }}>{texts.turnOffHere}</button>}
            <a className="chip" href={screenHref(SCREEN, id)} aria-label={texts.openInYours(plainly(name))}>{texts.open}</a>
          </div>
        </div>
      ))}
      {inAll.length > 0 && <div key="in all" className="where">
        <p><Theirs text={texts.areOnInEveryChat(listed(inAll.map(({name}) => `“${name}”`)), inAll.length)} /></p>
        <a className="chip" href={screenHref(SCREEN, inAll.length === 1 ? inAll[0].id : undefined)}>{texts.yourExtensions}</a>
      </div>}
      {error && <p className="error" role="alert">{error}</p>}
    </section>
    <OnlyHere />
  </>
}
