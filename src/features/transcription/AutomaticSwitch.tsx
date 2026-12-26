import {useSyncExternalStore} from 'react'
import {useStill} from '@/app/context'
import {SettingsSection} from '@/app/SettingsSection'
import {CRASHED} from './CrashNotice'
import * as device from './device'
import {describeDownload, DownloadNote} from './DownloadNote'
import {useDownload, useWhyNot} from './useTranscription'

/** Transcribing without a tap, for this device. */
export const AutomaticSwitch = () => {
  const reason = useStill(useWhyNot())
  if (reason === undefined) return null
  return <SettingsSection title="Voice messages as text">{reason ? <p className="quiet">{reason}</p> : <Choices />}</SettingsSection>
}

const Choices = () => {
  const {automatic, crashed} = useSyncExternalStore(device.subscribe, device.current)
  const {work, here: found, turnOn, remove} = useDownload()
  const here = useStill(found)
  return (
    <>
      {crashed && <p role="status">{CRASHED}</p>}
      <p>{automatic ? 'New ones are transcribed automatically.' : 'They are transcribed only when you tap.'}</p>
      {here && here !== 'all' && <p className="quiet"><DownloadNote /></p>}
      {work && work.phase !== 'failed'
        ? <p role="status">{describeDownload(work)}</p>
        : <button className="secondary" onClick={() => (automatic ? device.setAutomatic(false) : void turnOn())}>{automatic ? 'Only when I tap' : 'Transcribe automatically'}</button>}
      {here && here !== 'nothing' && !work && <button className="secondary" onClick={() => void remove()}>Remove the download</button>}
      {work?.phase === 'failed' && <p className="error" role="alert">{work.error}</p>}
      <p className="quiet">
        This happens on your device, so no company gets to hear or read anything. The text of your own voice messages is added to them, for everyone in the chat. By itself that happens only to those you send while achat is open here. The text of others only you see.
      </p>
      <p className="quiet"><small>Speech recognition by <a href="https://huggingface.co/nvidia/parakeet-tdt-0.6b-v2" target="_blank" rel="noreferrer noopener">NVIDIA Parakeet TDT 0.6B v2</a> (CC BY 4.0), converted for browsers by <a href="https://github.com/narcotic-sh/parakeet.wgsl" target="_blank" rel="noreferrer noopener">parakeet.wgsl</a> (<a href="/licenses/parakeet.wgsl.txt" target="_blank">licences</a>). English only.</small></p>
    </>
  )
}
