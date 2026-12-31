// Accepts invitations from servers that the person named, such as that of a bridge of their own, which makes a conversation for each chat elsewhere.
import {useChat, useChatData, useKept, useStill} from '@/app/context'
import {acceptedInvitationsFacet, backgroundFacet, settingsFacet, type AcceptedInvitations, type BackgroundWork} from '@/app/extensionPoints'
import {SettingsSection} from '@/app/SettingsSection'
import {useSettled} from '@/app/settled'
import './acceptInvitations.css'
import {useAttempt} from './useAttempt'

/** The whole name has to be the same: anybody can have a server whose name only ends like it. Without word from the bridge it could be a
 *  message request, which people see only in a folder of its own elsewhere. */
export const isFromOwnBridge: AcceptedInvitations['accepts'] = ({server, bridged}, {invitations}) =>
  !!invitations.servers()?.includes(server) && bridged?.isRequest === false

export const acceptAll: BackgroundWork['start'] = (chat, points) =>
  chat.invitations.acceptWhere(invitation => points.read(acceptedInvitationsFacet).some(({accepts}) => accepts(invitation, chat)))

interface Written {
  name: string
}
const isWritten = ({name}: Partial<Written>) => typeof name === 'string' && name.trim() !== ''

const BOT = {
  new: 'Notifications of its chats come without their text.',
  confirmed: 'Notifications show what’s written in its chats.',
  changed: 'It has another key than when you confirmed it, so notifications come without their text. That’s normal if you’ve set up the bridge anew. If you haven’t, don’t confirm it.',
}
/** A bridge encrypts for the people it brings. Whose word that is, only this person can say (src/chat/bridgeBots.ts). */
const BridgeBots = () => {
  const {bridgeBots} = useChat()
  const bots = useStill(useChatData(chat => chat.bridgeBots.list(), []))
  const {busy, error, attempt} = useAttempt()
  const settled = useSettled<HTMLUListElement>()
  if (!bots?.length) return error ? <p className="error" role="alert">{error}</p> : null
  return <>
    <ul className="own-servers" aria-label="Bots of your bridges" {...settled}>
      {bots.map(({id, chats, state}) => (
        <li key={id}>
          <span>{id}, {chats === 1 ? 'one chat' : `${chats} chats`}<span className="quiet">{BOT[state]}</span></span>
          {state === 'confirmed'
            ? <button className="chip" disabled={busy} aria-label={`Don’t trust ${id} any more`} onClick={() => void attempt(() => bridgeBots.forget(id))}>Undo</button>
            : <button className="chip" disabled={busy} aria-label={`${id} is my bridge’s bot`} onClick={() => void attempt(() => bridgeBots.confirm(id))}>It’s my bridge’s bot</button>}
        </li>
      ))}
    </ul>
    <p className="quiet">The bot encrypts what people write to you elsewhere. Confirm it if it’s the one of the bridge that you’ve set up. Then notifications show the text, on all your devices, and go by what the bot says about who wrote it.</p>
    {error && <p className="error" role="alert">{error}</p>}
  </>
}

const OwnServers = () => {
  const {invitations} = useChat()
  const servers = useStill(useChatData(chat => chat.invitations.servers(), []))
  const [written, setWritten] = useKept<Written>('invitation-server', '', isWritten)
  const {busy, error, attempt} = useAttempt()
  const settled = useSettled<HTMLUListElement>()
  const name = written?.name ?? ''
  const add = () => attempt(async () => {
    await invitations.addServer(name)
    setWritten(null)
  })
  return (
    <SettingsSection title="Invitations from your own server">
      <p>A bridge brings chats from elsewhere, such as Messenger, and invites you to each. If you run one, achat can accept its invitations by itself, while it’s open on any of your devices. Message requests still ask, and so does whatever the bridge says nothing about.</p>
      <p>Its chats with one other person become direct chats: they’re under People, and notify like those. That can take ten minutes for a new one, or up to a day if much is written there, so that old messages that the bridge brings along make no sound. What you choose for a chat stays. What you write elsewhere yourself makes no sound. All of that stays as it is if you remove the server.</p>
      {!servers && <p className="quiet" role="status">Loading…</p>}
      {!!servers?.length && (
        <ul className="own-servers" aria-label="Accepted without asking" {...settled}>
          {servers.map(server => (
            <li key={server}><span>{server}</span><button className="chip" disabled={busy} aria-label={`Remove ${server}`} onClick={() => void attempt(() => invitations.removeServer(server))}>Remove</button></li>
          ))}
        </ul>
      )}
      {!!servers?.length && <BridgeBots />}
      <form className="own-server" onSubmit={event => {
        event.preventDefault()
        if (name.trim() && !busy) void add()
      }}>
        <label>Name of the server<input value={name} readOnly={busy} placeholder="bridge.example.org" inputMode="url" autoCapitalize="none" autoCorrect="off" spellCheck={false} autoComplete="off" onChange={event => setWritten({name: event.target.value})} /></label>
        <button className="secondary" disabled={busy || !name.trim()}>Add</button>
      </form>
      {error && <p className="error" role="alert">{error}</p>}
      <p className="quiet">The name is what comes after the colon in the bridge’s address, as in @bot:bridge.example.org. Only add a server that’s your own: whoever runs it, and everyone with an account there, can put you into conversations without asking.</p>
    </SettingsSection>
  )
}

export const acceptInvitationsFeature = [
  acceptedInvitationsFacet.of({id: 'own-bridge', accepts: isFromOwnBridge}),
  backgroundFacet.of({fixed: true, id: 'accept-invitations', start: acceptAll}),
  settingsFacet.of({fixed: true, id: 'invitations', Component: OwnServers}, {precedence: 0.4}), // for few people
]
