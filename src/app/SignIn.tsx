import {useState, type FormEvent} from 'react'
import {discoverSignIn, type SignInMethod} from '@/engine/homeserver'
import {beginOAuth} from '@/engine/oauth'
import {SourceLink} from './SourceLink'

export interface PasswordSignIn {
  homeserver: string
  user: string
  password: string
}

export const SignIn = ({initialError, onPassword}: {initialError?: string; onPassword: (details: PasswordSignIn) => Promise<void>}) => {
  const [server, setServer] = useState('matrix.org')
  const [method, setMethod] = useState<Extract<SignInMethod, {kind: 'password'}> | null>(null)
  const [user, setUser] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(initialError ?? '')

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    setBusy(true)
    setError('')
    try {
      if (method) return await onPassword({homeserver: method.homeserver, user, password})
      const found = await discoverSignIn(server)
      if (found.kind === 'password') setMethod(found)
      else location.assign(await beginOAuth(found.homeserver, found.server))
    } catch (e) {
      setError((e as Error).message)
    }
    setBusy(false)
  }

  return (
    <main className="gate">
      <form onSubmit={submit}>
        <h1>achat</h1>
        <label>Server
          <input value={server} onChange={e => { setServer(e.target.value); setMethod(null) }} autoCapitalize="none" autoCorrect="off" spellCheck={false} required />
        </label>
        {method && <>
          <label>Username
            <input value={user} onChange={e => setUser(e.target.value)} autoComplete="username" autoCapitalize="none" required autoFocus />
          </label>
          <label>Password
            <input type="password" value={password} onChange={e => setPassword(e.target.value)} autoComplete="current-password" required />
          </label>
        </>}
        {error && <p className="error" role="alert">{error}</p>}
        <button className="primary" disabled={busy}>{busy ? 'One moment…' : method ? 'Sign in' : 'Continue'}</button>
        <small className="quiet"><SourceLink /></small>
      </form>
    </main>
  )
}
