import {messageExtrasFacet, sidePanelItemsFacet} from '@/app/extensionPoints'
import {AutomaticSwitch} from './AutomaticSwitch'
import {Transcript} from './Transcript'
import './transcription.css'

export const transcriptionFeature = [
  messageExtrasFacet.of({id: 'transcript', place: 'bottom', Component: Transcript}),
  sidePanelItemsFacet.of({id: 'transcription', Component: AutomaticSwitch}),
]
