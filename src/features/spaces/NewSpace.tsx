import {useChat, useKept} from '@/app/context'
import {goInstead, screenHref} from '@/app/route'
import {useAttempt} from '../useAttempt'
import {SPACE} from './screens'
import './spaces.css'

interface Begun {
  name: string
}
const isBegun = ({name}: Partial<Begun>) => typeof name === 'string' && name.trim() !== ''

export const NewSpace = () => {
  const {spaces} = useChat()
  const [begun, keep] = useKept<Begun>('new-space', '', isBegun)
  const {busy, error, attempt} = useAttempt()
  const name = begun?.name ?? ''
  const create = () => attempt(async () => {
    const here = location.hash
    const id = await spaces.create({name: name.trim(), people: []})
    keep(null)
    if (location.hash === here) goInstead(screenHref(SPACE, id))
  })
  return (
    <form className="space-form" onSubmit={event => {
      event.preventDefault()
      void create()
    }}>
      <p className="quiet">A space is a group of rooms, for a family or a club. You add rooms and invite people next.</p>
      <label>Name<input required value={name} onChange={event => keep({name: event.target.value})} /></label>
      {error && <p className="error" role="alert">{error}</p>}
      <button className="primary" disabled={busy || !name.trim()}>{busy ? 'Creating…' : 'Create space'}</button>
    </form>
  )
}
