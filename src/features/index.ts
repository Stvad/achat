import type {AppExtension} from '@/facets/facet.js'
import {captionsFeature} from './captions'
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
import {searchMessagesFeature} from './searchMessages'
import {spacesFeature} from './spaces'
import {startChatFeature} from './startChat'
import {textFeature} from './text'
import {threadsFeature} from './threads'
import {transcriptionFeature} from './transcription'
import {unsentFeature} from './unsent'
import {voiceFeature} from './voice'

/** One per line, by name, so that two added at once don't collide. When two renderers match the
 *  same message the later one wins, so the fallback comes first. */
export const features: AppExtension[] = [
  textFeature,
  captionsFeature,
  mediaFeature,
  mentionsFeature,
  threadsFeature, // before replies, so that a message says that it's in a thread and then what it answers
  repliesFeature,
  messageActionsFeature,
  messageNotificationsFeature,
  peopleFeature,
  pushTestFeature,
  reactionsFeature,
  readingFeature,
  roomMarksFeature,
  searchMessagesFeature,
  spacesFeature,
  startChatFeature,
  transcriptionFeature,
  unsentFeature,
  voiceFeature,
]
