import type {AppExtension} from '@/facets/facet.js'
import {mediaFeature} from './media'
import {messageActionsFeature} from './messageActions'
import {messageNotificationsFeature} from './messageNotifications'
import {peopleFeature} from './people'
import {pushTestFeature} from './pushTest'
import {reactionsFeature} from './reactions'
import {textFeature} from './text'

/** Order matters: later features win when two match the same message. */
export const features: AppExtension[] = [
  textFeature, mediaFeature, reactionsFeature, messageActionsFeature, peopleFeature, messageNotificationsFeature, pushTestFeature,
]
