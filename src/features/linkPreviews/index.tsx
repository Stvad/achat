import {useEffect, useState, useSyncExternalStore} from 'react'
import {useChat, useDraft, useFacet} from '@/app/context'
import {linkSitesFacet, messageExtrasFacet, roomStatusFacet, sentAlongFacet, settingsFacet} from '@/app/extensionPoints'
import {SettingsSection} from '@/app/SettingsSection'
import {useSettled} from '@/app/settled'
import type {ChatApi} from '@/chat/api'
import {useBlobUrl} from '../media/useBlobUrl'
import {createCards, type Card, type Cards} from './cards'
import {LinkCard, LinkCards} from './LinkCard'
import {areOn, turn} from './setting'
import {SITES} from './sites'
import './linkPreviews.css'

const all = new WeakMap<ChatApi, Cards>()
/** Of a chat, or of a thread, which has text boxes of its own. */
const cardsOf = (chat: ChatApi): Cards => {
  const known = all.get(chat) ?? createCards(chat, {isOn: areOn})
  all.set(chat, known)
  return known
}

const OwnPicture = ({picture}: {picture: Blob}) => {
  const {url} = useBlobUrl('own', async () => picture)
  return url && <img src={url} alt="" draggable={false} />
}
const OwnCard = ({card, onRemove}: {card: Card; onRemove: () => void}) => (
  <div className="own-link-card" aria-busy={card.picture !== null && card.address === null} {...useSettled<HTMLDivElement>()}>
    <LinkCard link={{...card, url: card.link}} picture={card.picture && <OwnPicture picture={card.picture} />} />
    <button className="icon-button" aria-label="Send without this preview" onClick={onRemove}>×</button>
  </div>
)

/** Above the text box, for a link in it. */
const Above = ({roomId}: {roomId: string}) => {
  const chat = useChat()
  const cards = cardsOf(chat)
  const sites = useFacet(linkSitesFacet)
  const {text, mode} = useDraft(roomId)
  const isChange = !!mode && !mode.replyTo // then what was typed for a new message lies aside
  useEffect(() => { if (!isChange) cards.see(roomId, text, sites) }, [cards, roomId, text, isChange, sites])
  const card = useSyncExternalStore(cards.subscribe, () => cards.current(roomId))
  return card && !isChange ? <OwnCard key={card.link} card={card} onRemove={() => cards.remove(roomId)} /> : null
}

const Setting = () => {
  const [isOn, setIsOn] = useState(areOn)
  const [failed, setFailed] = useState(false)
  return (
    <SettingsSection title="Previews of links you send">
      <label className="switch"><input type="checkbox" checked={isOn} onChange={({target: {checked}}) => {
        setFailed(!turn(checked))
        setIsOn(areOn())
      }} /> Show what a link leads to</label>
      {failed && <p className="error" role="alert">This device has no room left to remember that.</p>}
      <p className="quiet">When you write a link, this device opens it to get its title and picture. So the site learns that somebody here has the link, and your internet address, as when you open it. Links that others send you are never opened by themselves. Only for this device.</p>
    </SettingsSection>
  )
}

export const linkPreviewsFeature = [
  messageExtrasFacet.of({id: 'link-previews', place: 'bottom', Component: LinkCards}),
  roomStatusFacet.of({id: 'link-preview', Component: Above}),
  sentAlongFacet.of({id: 'link-preview', add: (body, {roomId, chat}) => {
    const linkPreview = cardsOf(chat).send(roomId, body)
    return linkPreview === undefined ? {} : {linkPreview}
  }}),
  ...SITES.map(site => linkSitesFacet.of(site)),
  settingsFacet.of({id: 'link-previews', Component: Setting}),
]
