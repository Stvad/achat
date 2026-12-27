import {useState, type FormEvent, type ReactNode} from 'react'
import {discoverSignIn} from '@/engine/homeserver'
import {beginOAuth} from '@/engine/oauth'

export interface PasswordSignIn {
  homeserver: string
  user: string
  password: string
}

export const SignIn = ({initialError, children, onPassword}: {initialError?: string; children?: ReactNode; onPassword: (details: PasswordSignIn) => Promise<void>}) => {
  const [server, setServer] = useState('matrix.org')
  const [found, setFound] = useState<{typed: string; homeserver: string} | null>(null)
  /** Only for the name on the screen: the password goes there. */
  const homeserver = found?.typed === server ? found.homeserver : null
  const [user, setUser] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(initialError ?? '')

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    setBusy(true)
    setError('')
    try {
      if (homeserver) return await onPassword({homeserver, user, password})
      const method = await discoverSignIn(server)
      if (method.kind === 'password') setFound({typed: server, homeserver: method.homeserver})
      else location.assign(await beginOAuth(method.homeserver, method.server))
    } catch (e) {
      setError((e as Error).message)
    }
    setBusy(false)
  }

  return (
    <main className="gate">
      {children}
      <form onSubmit={submit}>
        <h1>achat</h1>
        <label>Server
          <input value={server} onChange={e => { setServer(e.target.value); setPassword('') }} readOnly={busy} autoCapitalize="none" autoCorrect="off" spellCheck={false} required />
        </label>
        {homeserver && <>
          <label>Username
            <input value={user} onChange={e => setUser(e.target.value)} autoComplete="username" autoCapitalize="none" required autoFocus />
          </label>
          <label>Password
            <input type="password" value={password} onChange={e => setPassword(e.target.value)} autoComplete="current-password" required />
          </label>
        </>}
        {error && <p className="error" role="alert">{error}</p>}
        <button className="primary" disabled={busy}>{busy ? 'One moment…' : homeserver ? 'Sign in' : 'Continue'}</button>
      </form>
    </main>
  )
}
