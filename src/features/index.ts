import type {AppExtension} from '@/facets/facet.js'
import {mediaFeature} from './media'
import {messageNotificationsFeature} from './messageNotifications'
import {pushTestFeature} from './pushTest'
import {textFeature} from './text'

/** Order matters: later features win when two match the same message. */
export const features: AppExtension[] = [textFeature, mediaFeature, messageNotificationsFeature, pushTestFeature]
