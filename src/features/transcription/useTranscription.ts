import {useCallback, useEffect, useState, useSyncExternalStore} from 'react'
import {useWholeChat} from '@/app/context'
import type {ChatApi} from '@/chat/api'
import {onRecording} from '../voice/microphone'
import * as device from './device'
import {downloaded, openParakeet, removeDecodedSound, removeDownload, whyNot} from './parakeet'
import {createTranscriber, type Transcriber, type Work} from './transcriber'
import {createTranscriptions, type Transcription, type Transcriptions} from './transcriptions'
import {openTranscripts} from './transcripts'

const inBackground = () => document.visibilityState === 'hidden'

/** One for each sign-in, so nothing of one account is left for the next. */
let current: {chat: ChatApi; transcriber: Transcriber; transcriptions: Transcriptions} | undefined
const currentOf = (chat: ChatApi) => {
  if (current?.chat !== chat) {
    void current?.transcriber.stop()
    const transcriber = createTranscriber({open: openParakeet, onLoaded: device.setLoaded, inBackground})
    current = {chat, transcriber, transcriptions: createTranscriptions({chat, transcriber, transcripts: openTranscripts()})}
  }
  return current
}
const useCurrent = () => currentOf(useWholeChat())

/** Someone who starts recording will want the text soon after. While they talk there's time to load the model.
 *  Again when they stop, because a long recording outlasts `IDLE_MS`. */
export const getReadyWhileRecording = (chat: ChatApi): (() => void) => {
  const stop = onRecording(() => {
    if (device.current().automatic && !inBackground()) void currentOf(chat).transcriber.getReady()
  })
  return () => {
    stop()
    // Another tab that takes over would take a model still loaded here for a crash.
    if (current?.chat === chat) current.transcriber.rest()
  }
}

// A phone soon ends an app that keeps this much memory in the background.
document.addEventListener('visibilitychange', () => inBackground() && current?.transcriber.rest())

/** For signing out. The transcripts themselves go with the other databases. */
export const forgetTranscriptions = async (): Promise<void> => {
  const ended = current?.transcriber.stop()
  device.forget()
  await ended
  await removeDecodedSound()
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

export const useDownload = () => {
  const {transcriber} = useCurrent()
  const work = useSyncExternalStore(transcriber.subscribe, () => transcriber.of('model'))
  const [here, setHere] = useState<'nothing' | 'part' | 'all'>()
  const look = useCallback(() => void downloaded().then(setHere, () => {}), [])
  // Again when a download ends, which someone may have started before leaving this page.
  const busy = !!work && work.phase !== 'failed'
  useEffect(look, [look, busy])
  return {
    work, here,
    /** Downloads the model if needed. Covers what's sent from now on, not from when that's done. */
    turnOn: async (): Promise<boolean> => {
      const now = Date.now()
      const done = await transcriber.download()
      if (done) device.setAutomatic(true, now)
      look()
      return done
    },
    remove: async () => {
      device.setAutomatic(false)
      transcriber.rest()
      await removeDownload()
      look()
    },
  }
}

export const useTranscription = (eventId: string): Transcription & {work: Work | null; transcriptions: Transcriptions} => {
  const {transcriber, transcriptions} = useCurrent()
  useEffect(() => void transcriptions.look(eventId), [transcriptions, eventId])
  const known = useSyncExternalStore(transcriptions.subscribe, useCallback(() => transcriptions.of(eventId), [transcriptions, eventId]))
  const work = useSyncExternalStore(transcriber.subscribe, useCallback(() => transcriber.of(eventId), [transcriber, eventId]))
  return {...known, work, transcriptions}
}
