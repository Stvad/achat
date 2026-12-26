import {useEffect, useRef, useState} from 'react'
import {useChat} from '@/app/context'
import {composerActionsFacet, messageRenderersFacet} from '@/app/extensionPoints'
import type {Message} from '@/chat/api'

/** Turns true once the element is near the visible part of the conversation, and stays true. */
const useNearView = () => {
  const ref = useRef<HTMLDivElement>(null)
  const [near, setNear] = useState(false)
  useEffect(() => {
    if (near) return
    const observer = new IntersectionObserver(([entry]) => entry.isIntersecting && setNear(true), {root: ref.current!.closest('.timeline'), rootMargin: '400px 0px'})
    observer.observe(ref.current!)
    return () => observer.disconnect()
  }, [near])
  return [ref, near] as const
}

const useMediaUrl = (message: Message, wanted = true) => {
  const chat = useChat()
  const [state, setState] = useState<{url?: string; error?: string}>({})
  useEffect(() => {
    // A message that is still sending has a temporary id; wait for the real one.
    if (!wanted || message.status !== 'sent') return
    let url: string | undefined
    let cancelled = false
    chat.media(message).then(
      blob => {
        if (cancelled) return
        url = URL.createObjectURL(blob)
        setState({url})
      },
      (error: Error) => !cancelled && setState({error: error.message}),
    )
    return () => {
      cancelled = true
      if (url) URL.revokeObjectURL(url)
    }
    // A sent message's file never changes, but its Message object is rebuilt on every sync.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chat, message.id, message.status, wanted])
  return state
}

const Image = ({message}: {message: Message}) => {
  const [ref, near] = useNearView()
  const {url, error} = useMediaUrl(message, near)
  return (
    <div ref={ref}>
      {error ? <p className="text quiet">{message.body}: {error}</p>
        : url ? <img className="media" src={url} alt={message.body} />
          : <div className="media placeholder" />}
    </div>
  )
}

const Video = ({message}: {message: Message}) => {
  const [wanted, setWanted] = useState(false)
  const {url, error} = useMediaUrl(message, wanted)
  if (error) return <p className="text quiet">{message.body}: {error}</p>
  if (url) return <video className="media" src={url} controls autoPlay playsInline />
  return <button className="file" onClick={() => setWanted(true)} disabled={wanted}>{wanted ? 'Loading…' : `Play ${message.body}`}</button>
}

const SPEED = {min: 1, max: 3, step: 0.25}
const SPEED_KEY = 'achat.playback-speed'

const Audio = ({message}: {message: Message}) => {
  const [ref, near] = useNearView()
  const {url, error} = useMediaUrl(message, near)
  const player = useRef<HTMLAudioElement>(null)
  const [speed, setSpeed] = useState(() => Number(localStorage.getItem(SPEED_KEY)) || 1)
  const applySpeed = () => {
    if (player.current) player.current.playbackRate = speed
  }
  useEffect(applySpeed)
  const change = (by: number) => {
    const changed = Math.min(SPEED.max, Math.max(SPEED.min, speed + by))
    localStorage.setItem(SPEED_KEY, String(changed))
    setSpeed(changed)
  }
  return (
    <div className="audio" ref={ref}>
      {error && <p className="text quiet">{message.body}: {error}</p>}
      <audio ref={player} src={url} controls onLoadedMetadata={applySpeed} onPlay={applySpeed} />
      <span className="speed" role="group" aria-label="Playback speed">
        <button onClick={() => change(-SPEED.step)} disabled={speed <= SPEED.min} aria-label="Slower">−</button>
        <output>{speed}×</output>
        <button onClick={() => change(SPEED.step)} disabled={speed >= SPEED.max} aria-label="Faster">+</button>
      </span>
    </div>
  )
}

const FileLink = ({message}: {message: Message}) => {
  const chat = useChat()
  const [error, setError] = useState('')
  const save = async () => {
    try {
      const url = URL.createObjectURL(await chat.media(message))
      Object.assign(document.createElement('a'), {href: url, download: message.body || 'file'}).click()
      setTimeout(() => URL.revokeObjectURL(url), 60_000)
    } catch (e) {
      setError((e as Error).message)
    }
  }
  return <button className="file" onClick={save}>{error || `Save ${message.body}`}</button>
}

const AttachFile = ({roomId}: {roomId: string}) => {
  const chat = useChat()
  const [state, setState] = useState<'idle' | 'sending' | 'failed'>('idle')
  const send = async (file: File | undefined) => {
    if (!file) return
    setState('sending')
    setState(await chat.sendFile(roomId, file).then(() => 'idle' as const, error => {
      console.warn('The file didn’t send', error)
      return 'failed' as const
    }))
  }
  return (
    <label className="icon-button" title={state === 'failed' ? 'That file didn’t send. Try again.' : 'Attach a file'}>
      {state === 'sending' ? '…' : state === 'failed' ? '!' : '+'}
      <input type="file" aria-label="Attach a file" disabled={state === 'sending'} onChange={e => {
        void send(e.target.files?.[0])
        e.target.value = ''
      }} />
    </label>
  )
}

const kind = (...kinds: string[]) => (message: Message) => kinds.includes(message.kind)

export const mediaFeature = [
  messageRenderersFacet.of({id: 'image', matches: kind('m.image', 'm.sticker'), Component: Image}),
  messageRenderersFacet.of({id: 'video', matches: kind('m.video'), Component: Video}),
  messageRenderersFacet.of({id: 'audio', matches: kind('m.audio'), Component: Audio}),
  messageRenderersFacet.of({id: 'file', matches: kind('m.file'), Component: FileLink}),
  composerActionsFacet.of({id: 'attach-file', Component: AttachFile}),
]
