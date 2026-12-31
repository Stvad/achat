import {useEffect, useState} from 'react'
import {useChat, useChatData} from '@/app/context'
import {Picture} from '@/app/Picture'
import {goInstead, recoveryHref, roomListHref, routeBefore} from '@/app/route'
import type {Identity, Person} from '@/chat/api'
import {Comparing, type ComparingWords} from '../devices/Comparing'
import {useAttempt} from '../useAttempt'
import {usePerson} from './usePerson'

const leave = () => (routeBefore().roomId ? history.back() : goInstead(roomListHref))

const words = (name: string): ComparingWords => ({
  question: `Does ${name} see the same?`,
  look: 'In the same order. Look at each other’s screen, or read them out on a call where you know the voice. Don’t compare them in a chat: whoever is in between could change that too.',
  almost: `${name} has to say so too.`,
  slow: `This takes longer than usual. ${name} may still be looking. If it says there that you’re verified already, the answer may have got lost on the way: start again.`,
  why: {
    declined: `${name} said no, it took too long, or you both asked at the same moment, which calls off both. If so, one of you tries again and the other waits.`,
    stopped: `It was stopped by ${name}, or took longer than a minute. Nothing was verified.`,
    different: `You didn’t see the same, so nothing was verified. Someone may be in between, or it isn’t ${name}’s device. Try once more. If they differ again, don’t write anything private to ${name}.`,
    failed: 'That didn’t finish. Try again.',
  },
})

const About = ({person: {id, name}, identity}: {person: Person; identity: Identity}) => {
  const {trust, unconfirmed} = identity
  return (
    <>
      {trust === 'verified' && <p role="status"><b>You’ve verified {name}.</b> achat warns you if that stops being true.</p>}
      {trust === 'verified' && unconfirmed.length > 0 && (
        <p className="error">But {name} is signed in on something they haven’t confirmed: {unconfirmed.map(device => `“${device}”`).join(', ')}. Whoever has {unconfirmed.length === 1 ? 'it' : 'them'} gets what you write too, so ask {name} about {unconfirmed.length === 1 ? 'it' : 'them'}. What’s theirs, they can verify there with their recovery key or another device.</p>
      )}
      {trust === 'changed' && <p className="error"><b>{name} isn’t verified any more.</b> Their identity or yours may have changed since you compared emoji. Ask them, in person or on a call, whether they started over without their recovery key, and compare again.</p>}
      {trust === 'none' && <p>{name} can’t be verified yet: their account has no identity to check. They get one with a recovery key, which achat offers them.</p>}
      {(trust === 'unverified' || trust === 'changed') && (
        <p>You both see a few emoji and check that they’re the same, side by side or on a call. Then you know that messages from {id} are from {name}, and that nobody in between can read along, the servers included.</p>
      )}
    </>
  )
}

export const VerifyPerson = ({argument}: {argument: string | null}) => (argument?.startsWith('@') ? <Verify key={argument} personId={argument} /> : <p className="quiet pad">There’s nobody here.</p>)

const Verify = ({personId}: {personId: string}) => {
  const {verifyPerson, identities} = useChat()
  const person = usePerson(personId)
  const current = useChatData(chat => chat.verifyPerson.current(), [])
  const canVerify = useChatData(chat => chat.verifyPerson.canVerify(), [])
  const asked = useChatData(chat => chat.verifyPerson.asked(), [])
  const {busy, error, attempt} = useAttempt()
  /** Looked at anew, or nothing: this page says who someone is. */
  const [isLooked, setLooked] = useState<'no' | 'yes' | 'failed'>('no')
  const [tries, setTries] = useState(0)
  useEffect(() => {
    let left = false
    identities.look(personId).then(() => left || setLooked('yes'), () => left || setLooked('failed'))
    return () => { left = true }
  }, [identities, personId, tries])
  const identity = useChatData(chat => chat.identities.of(personId), [personId])
  useEffect(() => () => verifyPerson.stop(), [verifyPerson])
  const start = () => void attempt(() => verifyPerson.start(personId))
  const {name} = person
  const isAsked = asked?.personId === personId
  if (current?.personId === personId && !(current.now.step === 'ended' && isAsked)) {
    return (
      <Comparing now={current.now} answers={verifyPerson} words={words(name)} again={start} close={() => (current.now.step === 'waiting' ? verifyPerson.stop() : leave())}
        done={`Messages from ${name} are from ${name}. At the top of your chat and in lists of people you’ll see a shield beside ${name}, and achat warns you if that stops being true.`}
        waiting={<>
          <h3 role="status">Waiting for {name}</h3>
          <p>They see your question above their room list in achat. In Element they accept it, and choose to verify by emoji.</p>
        </>} />
    )
  }
  // Their side can have missed the end of the last one, or be starting over.
  const mayCompare = identity?.trust === 'unverified' || identity?.trust === 'changed' || (identity?.trust === 'verified' && isAsked)
  return (
    <div className="comparing">
      <div className="about"><Picture id={person.id} name={name} picture={person.picture} shape="person" size="large" /><h3>{name}</h3>{name !== personId && <p className="quiet">{personId}</p>}</div>
      {isLooked === 'failed' ? <><p className="error" role="alert">Who this is can’t be checked right now. That needs a connection.</p><button className="secondary" onClick={() => setTries(tries + 1)}>Check again</button></> : isLooked === 'yes' && identity && <About person={person} identity={identity} />}
      {error && <p className="error" role="alert">{error}</p>}
      {isLooked === 'yes' && mayCompare && canVerify === false && <p>First <a href={recoveryHref}>get your keys onto this device</a>. Without them it can’t vouch for anyone.</p>}
      {isLooked === 'yes' && mayCompare && canVerify && <button className="primary" disabled={busy} onClick={start}>{isAsked ? 'Compare emoji now' : `Ask ${name} to compare`}</button>}
    </div>
  )
}
