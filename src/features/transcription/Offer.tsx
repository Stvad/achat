import {useEffect} from 'react'
import * as device from './device'
import {describeDownload, DownloadNote} from './DownloadNote'
import {useDownload} from './useTranscription'

/** Asks someone who just sent a voice message whether to do this for all of them. */
export const Offer = ({onAccepted}: {onAccepted: () => void}) => {
  const {work, here, look, turnOn} = useDownload()
  useEffect(look, [look])
  const busy = work && work.phase !== 'failed'
  const accept = async () => {
    if (await turnOn()) onAccepted()
  }
  return (
    <section className="transcript-offer" aria-label="Automatic transcripts">
      <h3>Add transcripts to your voice messages automatically?</h3>
      <p>Starting with this one. Everyone in the chat can read them. You also get transcripts of what others send, and only you see those. All of this happens on this device, for English only. You can change it later below the list of rooms.</p>
      {here && here !== 'all' && !busy && <p><DownloadNote /></p>}
      {work?.phase === 'failed' && <p className="error" role="alert">{work.error}</p>}
      {busy ? <p role="status">{describeDownload(work)}</p> : (
        <div className="transcript-choices">
          <button className="transcript-button strong" onClick={() => void accept()}>Add automatically</button>
          <button className="transcript-button" onClick={() => device.setAutomatic(false)}>No thanks</button>
        </div>
      )}
    </section>
  )
}
