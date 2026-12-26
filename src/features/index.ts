import type {AppExtension} from '@/facets/facet.js'
import {captionsFeature} from './captions'
import {mediaFeature} from './media'
import {messageActionsFeature} from './messageActions'
import {messageNotificationsFeature} from './messageNotifications'
import {peopleFeature} from './people'
import {pushTestFeature} from './pushTest'
import {reactionsFeature} from './reactions'
import {roomMarksFeature} from './roomMarks'
import {searchMessagesFeature} from './searchMessages'
import {spacesFeature} from './spaces'
import {startChatFeature} from './startChat'
import {textFeature} from './text'
import {transcriptionFeature} from './transcription'
import {unsentFeature} from './unsent'
import {voiceFeature} from './voice'

/** One per line, by name, so that two added at once don't collide. When two renderers match the
 *  same message the later one wins, so the fallback comes first. */
export const features: AppExtension[] = [
  textFeature,
  captionsFeature,
  mediaFeature,
  messageActionsFeature,
  messageNotificationsFeature,
  peopleFeature,
  pushTestFeature,
  reactionsFeature,
  roomMarksFeature,
  searchMessagesFeature,
  spacesFeature,
  startChatFeature,
  transcriptionFeature,
  unsentFeature,
  voiceFeature,
]
