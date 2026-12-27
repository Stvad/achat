import {backgroundFacet, messageExtrasFacet, noticesFacet, settingsFacet} from '@/app/extensionPoints'
import {AutomaticSwitch} from './AutomaticSwitch'
import {CrashNotice} from './CrashNotice'
import {Transcript} from './Transcript'
import './transcription.css'
import {getReadyWhileRecording} from './useTranscription'

export const transcriptionFeature = [
  messageExtrasFacet.of({id: 'transcript', place: 'bottom', Component: Transcript}),
  backgroundFacet.of({id: 'prepare-transcript', start: getReadyWhileRecording}),
  noticesFacet.of({id: 'transcription-crashed', Component: CrashNotice}),
  settingsFacet.of({id: 'transcription', Component: AutomaticSwitch}),
]
