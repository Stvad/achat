import {useState, useSyncExternalStore} from 'react'
import * as device from './device'
import {DownloadNote} from './DownloadNote'
import {useDownload, useWhyNot} from './useTranscription'

/** Transcribing without a tap, for this device. */
export const AutomaticSwitch = () => {
  const reason = useWhyNot()
  const {automatic, crashed} = useSyncExternalStore(device.subscribe, device.current)
  const [startOpen] = useState(crashed)
  const {work, here, look, download, remove} = useDownload()
  if (reason === undefined) return null
  const turnOn = async () => {
    if (await download()) device.setAutomatic(true)
    look()
  }
  return (
    <details className="transcribing" open={startOpen} onToggle={reason === null ? look : undefined}>
      <summary>Voice messages as text{automatic && ': automatic'}</summary>
      {reason ? <p className="quiet">{reason}</p> : (
        <>
          {crashed && <p role="status">achat ended while it was transcribing, probably because this device ran out of memory. It no longer does that by itself.</p>}
          <p className="quiet">
            This happens on your device, so no company gets to hear or read anything. The text of your own voice messages is added to them, for everyone in the chat. By itself that happens only to those you send while achat is open here. The text of others only you see.
          </p>
          {!here && <p className="quiet"><DownloadNote /></p>}
          {work && work.phase !== 'failed'
            ? <p role="status">{work.phase === 'downloading' ? `Downloading… ${Math.floor(work.fraction * 100)}%` : 'Getting ready…'}</p>
            : <button className="chip" onClick={() => (automatic ? device.setAutomatic(false) : void turnOn())}>{automatic ? 'Only when I tap' : 'Transcribe automatically'}</button>}
          {here && !work && <button className="chip" onClick={() => void remove()}>Remove the download</button>}
          <p className="quiet"><small>Speech recognition by <a href="https://huggingface.co/nvidia/parakeet-tdt-0.6b-v2" target="_blank" rel="noreferrer noopener">NVIDIA Parakeet TDT 0.6B v2</a> (CC BY 4.0), converted for browsers by <a href="https://github.com/narcotic-sh/parakeet.wgsl" target="_blank" rel="noreferrer noopener">parakeet.wgsl</a> (<a href="/licenses/parakeet.wgsl.txt" target="_blank">licences</a>). English only.</small></p>
          {work?.phase === 'failed' && <p className="error" role="alert">{work.error}</p>}
        </>
      )}
    </details>
  )
}
