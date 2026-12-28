import {useState, type FormEvent, type ReactNode} from 'react'
import {discoverSignIn} from '@/engine/homeserver'
import {beginOAuth} from '@/engine/oauth'
import {serversAt} from '@/engine/servers'

export interface PasswordSignIn {
  homeserver: string
  user: string
  password: string
}

interface Props {
  /** Null if the name of one is typed instead. */
  servers?: readonly string[] | null
  initialError?: string
  children?: ReactNode
  onPassword: (details: PasswordSignIn) => Promise<void>
}

export const SignIn = ({servers = serversAt(location.hostname), initialError, children, onPassword}: Props) => {
  const [server, setServer] = useState('')
  const [found, setFound] = useState<{typed: string; homeserver: string} | null>(null)
  /** Only for the name on the screen: the password goes there. */
  const homeserver = found?.typed === server ? found.homeserver : null
  const [user, setUser] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(initialError ?? '')

  const attempt = async (step: () => Promise<void>) => {
    setBusy(true)
    setError('')
    try {
      await step()
    } catch (e) {
      setError((e as Error).message)
    }
    setBusy(false)
  }
  const lookUp = async (name: string) => {
    const method = await discoverSignIn(name)
    if (method.kind === 'password') setFound({typed: name, homeserver: method.homeserver})
    else location.assign(await beginOAuth(method.homeserver, method.server))
  }
  const submit = (event: FormEvent) => {
    event.preventDefault()
    void attempt(() => (homeserver ? onPassword({homeserver, user, password}) : lookUp(server)))
  }
  const choose = (name: string) => {
    setServer(name)
    void attempt(() => lookUp(name))
  }

  const problem = error && <p className="error" role="alert">{error}</p>
  return (
    <main className="gate">
      {children}
      <form onSubmit={submit}>
        <h1>achat</h1>
        {servers && !homeserver ? <>
          {problem}
          {servers.map(name => (
            <button key={name} type="button" className="primary" disabled={busy} onClick={() => choose(name)}>{busy && name === server ? 'One moment…' : `Sign in with ${name}`}</button>
          ))}
        </> : <>
          {servers ? <p>Your account on {server}</p> : (
            <label>Server
              <input value={server} onChange={e => { setServer(e.target.value); setPassword('') }} readOnly={busy} autoCapitalize="none" autoCorrect="off" spellCheck={false} required />
            </label>
          )}
          {homeserver && <>
            <label>Username
              <input value={user} onChange={e => setUser(e.target.value)} autoComplete="username" autoCapitalize="none" required autoFocus />
            </label>
            <label>Password
              <input type="password" value={password} onChange={e => setPassword(e.target.value)} autoComplete="current-password" required />
            </label>
          </>}
          {problem}
          <button className="primary" disabled={busy}>{busy ? 'One moment…' : homeserver ? 'Sign in' : 'Continue'}</button>
        </>}
      </form>
    </main>
  )
}
