// Accepts invitations from servers that the person named, such as that of a bridge of their own, which makes a conversation for each chat elsewhere.
import {useChat, useChatData, useKept, useStill} from '@/app/context'
import {acceptedInvitationsFacet, backgroundFacet, settingsFacet, type AcceptedInvitations, type BackgroundWork} from '@/app/extensionPoints'
import {SettingsSection} from '@/app/SettingsSection'
import './acceptInvitations.css'
import {useAttempt} from './useAttempt'

/** The whole name has to be the same: anybody can have a server whose name only ends like it. */
export const isFromOwnServer: AcceptedInvitations['accepts'] = ({server}, {invitations}) => !!invitations.servers()?.includes(server)

export const acceptAll: BackgroundWork['start'] = (chat, points) =>
  chat.invitations.acceptWhere(invitation => points.read(acceptedInvitationsFacet).some(({accepts}) => accepts(invitation, chat)))

interface Written {
  name: string
}
const isWritten = ({name}: Partial<Written>) => typeof name === 'string' && name.trim() !== ''

const OwnServers = () => {
  const {invitations} = useChat()
  const servers = useStill(useChatData(chat => chat.invitations.servers(), [])) ?? []
  const [written, setWritten] = useKept<Written>('invitation-server', '', isWritten)
  const {busy, error, attempt} = useAttempt()
  const name = written?.name ?? ''
  const add = () => attempt(async () => {
    await invitations.addServer(name)
    setWritten(null)
  })
  return (
    <SettingsSection title="Invitations from your own server">
      <p>A bridge brings chats from elsewhere, such as Messenger, and invites you to each. If you run one, achat can accept its invitations by itself, while it’s open on any of your devices.</p>
      {servers.length > 0 && (
        <ul className="own-servers" aria-label="Accepted without asking">
          {servers.map(server => (
            <li key={server}><span>{server}</span><button className="chip" disabled={busy} aria-label={`Remove ${server}`} onClick={() => void attempt(() => invitations.removeServer(server))}>Remove</button></li>
          ))}
        </ul>
      )}
      <form className="own-server" onSubmit={event => {
        event.preventDefault()
        if (name.trim() && !busy) void add()
      }}>
        <label>Name of the server<input value={name} readOnly={busy} placeholder="bridge.example.org" inputMode="url" autoCapitalize="none" autoCorrect="off" spellCheck={false} autoComplete="off" onChange={event => setWritten({name: event.target.value})} /></label>
        <button className="secondary" disabled={busy || !name.trim()}>Add</button>
      </form>
      {error && <p className="error" role="alert">{error}</p>}
      <p className="quiet">Only add a server that’s your own. Whoever runs it, and everyone with an account there, can put you into conversations without asking.</p>
    </SettingsSection>
  )
}

export const acceptInvitationsFeature = [
  acceptedInvitationsFacet.of({id: 'own-server', accepts: isFromOwnServer}),
  backgroundFacet.of({fixed: true, id: 'accept-invitations', start: acceptAll}),
  settingsFacet.of({fixed: true, id: 'invitations', Component: OwnServers}, {precedence: 0.4}), // for few people
]
