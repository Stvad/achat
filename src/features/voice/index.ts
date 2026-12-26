import {messageRenderersFacet, noticesFacet, roomBannersFacet} from '@/app/extensionPoints'
import {NowPlaying, NowPlayingInList} from './NowPlaying'
import {VoiceMessage} from './VoiceMessage'
import './voice.css'

export const voiceFeature = [
  messageRenderersFacet.of({id: 'audio', matches: ({kind}) => kind === 'm.audio', Component: VoiceMessage}),
  noticesFacet.of({id: 'now-playing', Component: NowPlayingInList}),
  roomBannersFacet.of({id: 'now-playing', Component: NowPlaying}),
]
