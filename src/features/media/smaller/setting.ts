import {keptSize} from '../keptSize'
import {DEFAULT_SIZE, type VideoSize} from './plan'

/** What videos are sent as, unless somebody says otherwise for one. */
export const {read: readVideoSize, save: saveVideoSize} = keptSize<VideoSize>('achat.video-size', ['1080', '720', 'original'], DEFAULT_SIZE)
