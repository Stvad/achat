import {useCallback, useEffect, useState, useSyncExternalStore} from 'react'
import {useChat} from '@/app/context'
import type {ChatApi, Message} from '@/chat/api'
import {notes} from './device'
import {openParakeet, whyNot} from './parakeet'
import {createTranscriber, type RunOptions, type Transcriber, type Work} from './transcriber'
import {openTranscripts, type Transcripts} from './transcripts'

/** One for each sign-in, so nothing of one account is left for the next. */
const services = new WeakMap<ChatApi, {transcriber: Transcriber; transcripts: Transcripts}>()
const useServices = () => {
  const chat = useChat()
  if (!services.has(chat)) services.set(chat, {transcriber: createTranscriber({open: openParakeet, notes}), transcripts: openTranscripts()})
  return services.get(chat)!
}

let reason: Promise<string | null> | undefined
/** Null if this device can transcribe, or else why not. Undefined until that's known. */
export const useWhyNot = (): string | null | undefined => {
  const [known, setKnown] = useState<string | null>()
  useEffect(() => {
    (reason ??= whyNot()).then(setKnown, error => {
      console.warn('Can’t tell whether this device can transcribe', error)
      reason = undefined
    })
  }, [])
  return known
}

export const useDownload = (): {work: Work | null; download: () => Promise<boolean>} => {
  const {transcriber} = useServices()
  return {work: useSyncExternalStore(transcriber.subscribe, () => transcriber.of('model')), download: transcriber.download}
}

export interface Transcription {
  /** What this device has saved. Undefined until that's known. */
  text: string | null | undefined
  work: Work | null
  run(options?: RunOptions): Promise<void>
  /** Puts the text on your own message, for everyone. */
  attach(text: string): Promise<void>
  /** Why it couldn't be attached. */
  attachError: string | null
}

export const useTranscription = (message: Message & {eventId: string}): Transcription => {
  const chat = useChat()
  const {transcriber, transcripts} = useServices()
  const {eventId, mine} = message
  const [text, setText] = useState<string | null>()
  const [attachError, setAttachError] = useState<string | null>(null)
  useEffect(() => {
    transcripts.get(eventId).then(setText, error => {
      console.warn('Saved transcripts can’t be read', error)
      setText(null)
    })
  }, [transcripts, eventId])

  const attach = async (heard: string) => {
    setAttachError(null)
    await chat.changes.setCaption(message, {body: heard}).catch((error: Error) => setAttachError(error.message))
  }
  const run = async (options?: RunOptions) => {
    const heard = await transcriber.run(eventId, () => chat.media(message), options)
    if (heard === null) return
    setText(heard)
    await transcripts.save(eventId, heard).catch(error => console.warn('A transcript couldn’t be saved', error))
    if (mine && heard) await attach(heard)
  }
  return {text, work: useSyncExternalStore(transcriber.subscribe, useCallback(() => transcriber.of(eventId), [transcriber, eventId])), run, attach, attachError}
}
