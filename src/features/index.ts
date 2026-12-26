import type {AppExtension} from '@/facets/facet.js'
import {mediaFeature} from './media'
import {mentionsFeature} from './mentions'
import {messageActionsFeature} from './messageActions'
import {messageNotificationsFeature} from './messageNotifications'
import {peopleFeature} from './people'
import {pushTestFeature} from './pushTest'
import {reactionsFeature} from './reactions'
import {readingFeature} from './reading'
import {repliesFeature} from './replies'
import {roomMarksFeature} from './roomMarks'
import {spacesFeature} from './spaces'
import {startChatFeature} from './startChat'
import {textFeature} from './text'
import {unsentFeature} from './unsent'
import {voiceFeature} from './voice'

/** One per line, by name, so that two added at once don't collide. When two renderers match the
 *  same message the later one wins, so the fallback comes first. */
export const features: AppExtension[] = [
  textFeature,
  mediaFeature,
  mentionsFeature,
  repliesFeature,
  messageActionsFeature,
  messageNotificationsFeature,
  peopleFeature,
  pushTestFeature,
  reactionsFeature,
  readingFeature,
  roomMarksFeature,
  spacesFeature,
  startChatFeature,
  unsentFeature,
  voiceFeature,
]
