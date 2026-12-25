/** A signed-in device. Holds live credentials: never log it or hand it to an extension. */
export interface Session {
  homeserverUrl: string
  userId: string
  deviceId: string
  accessToken: string
  refreshToken?: string
  /** Present when the server uses OAuth; needed to refresh and revoke tokens. */
  oauthClientId?: string
}

const KEY = 'achat.session'

const isSession = (value: unknown): value is Session => {
  const s = value as Session | null
  return !!s && [s.homeserverUrl, s.userId, s.deviceId, s.accessToken].every(v => typeof v === 'string' && v !== '')
}

export const loadSession = (): Session | null => {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(KEY) ?? 'null')
    return isSession(parsed) ? parsed : null
  } catch {
    return null
  }
}

export const saveSession = (session: Session): void => localStorage.setItem(KEY, JSON.stringify(session))
export const clearSession = (): void => localStorage.removeItem(KEY)
