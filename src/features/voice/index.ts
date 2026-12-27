import {carriersFacet, composerActionsFacet, messageRenderersFacet, noticesFacet, roomBannersFacet} from '@/app/extensionPoints'
import {NowPlaying, NowPlayingInList} from './NowPlaying'
import {VoiceMessage} from './VoiceMessage'
import {carryRecording, VoiceRecorder} from './VoiceRecorder'
import './voice.css'

export const voiceFeature = [
  messageRenderersFacet.of({id: 'audio', matches: ({kind}) => kind === 'm.audio', Component: VoiceMessage}),
  composerActionsFacet.of({id: 'record-voice', Component: VoiceRecorder}),
  carriersFacet.of({id: 'recording', carry: carryRecording}),
  noticesFacet.of({id: 'now-playing', Component: NowPlayingInList}),
  roomBannersFacet.of({fixed: true, id: 'now-playing', Component: NowPlaying}),
]
