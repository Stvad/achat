import {messageExtrasFacet, noticesFacet, settingsFacet} from '@/app/extensionPoints'
import {AutomaticSwitch} from './AutomaticSwitch'
import {CrashNotice} from './CrashNotice'
import {Transcript} from './Transcript'
import './transcription.css'

export const transcriptionFeature = [
  messageExtrasFacet.of({id: 'transcript', place: 'bottom', Component: Transcript}),
  noticesFacet.of({id: 'transcription-crashed', Component: CrashNotice}),
  settingsFacet.of({id: 'transcription', Component: AutomaticSwitch}),
]
