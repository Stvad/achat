/** What one chat does with voice messages. */
export interface TranscriptionSettings {
  /** Transcribe voice messages without a tap. */
  automatic: boolean
  /** The company the person agreed may get this chat's audio. Agreeing to one is not agreeing to
   *  another, or to text. Models on this device need no permission. */
  audioMayGoTo: string | null
  /** The same for transcripts. */
  textMayGoTo: string | null
  /** What to do with a transcript, in plain words. Empty leaves it as it was heard. */
  instructions: string
}

const text = (value: unknown): string => typeof value === 'string' ? value.trim() : ''

/** Reads saved settings. Anything unclear counts as off, because on can send a private chat to a company. */
export const parseSettings = (saved: unknown): TranscriptionSettings => {
  const {automatic, audioMayGoTo, textMayGoTo, instructions} = (saved ?? {}) as Record<string, unknown>
  return {
    automatic: automatic === true,
    audioMayGoTo: text(audioMayGoTo) || null,
    textMayGoTo: text(textMayGoTo) || null,
    instructions: text(instructions),
  }
}
