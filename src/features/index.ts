import type {AppExtension} from '@/facets/facet.js'
import {acceptInvitationsFeature} from './acceptInvitations'
import {bridgedChatsFeature} from './bridgedChats'
import {captionsFeature} from './captions'
import {changeThisFeature} from './changeThis'
import {codeColoursFeature} from './codeColours'
import {devicesFeature} from './devices'
import {emojiNamesFeature} from './emojiNames'
import {extensionsFeature} from './extensions'
import {facesFeature} from './faces'
import {groupingFeature} from './grouping'
import {happeningsFeature} from './happenings'
import {installFeature} from './install'
import {keyboardFeature} from './keyboard'
import {linkPreviewsFeature} from './linkPreviews'
import {mediaFeature} from './media'
import {mentionsFeature} from './mentions'
import {messageActionsFeature} from './messageActions'
import {messageLinksFeature} from './messageLinks'
import {messageNotificationsFeature} from './messageNotifications'
import {newReactionsFeature} from './newReactions'
import {ownProfileFeature} from './ownProfile'
import {partnerAwayFeature} from './partnerAway'
import {peopleFeature} from './people'
import {personFeature} from './person'
import {pinsFeature} from './pins'
import {placesFeature} from './places'
import {pullRequestsFeature} from './pullRequests'
import {pushTestFeature} from './pushTest'
import {reactionsFeature} from './reactions'
import {readingFeature} from './reading'
import {remindersFeature} from './reminders'
import {repliesFeature} from './replies'
import {rolesFeature} from './roles'
import {roomMarksFeature} from './roomMarks'
import {roomWordsFeature} from './roomWords'
import {searchPeopleFeature} from './searchPeople'
import {searchMessagesFeature} from './searchMessages'
import {sharedFeature} from './shared'
import {shareTargetFeature} from './shareTarget'
import {spacesFeature} from './spaces'
import {startChatFeature} from './startChat'
import {textFeature} from './text'
import {threadsFeature} from './threads'
import {timelineButtonsFeature} from './timelineButtons'
import {transcriptionFeature} from './transcription'
import {unreadElsewhereFeature} from './unreadElsewhere'
import {unreadFromFeature} from './unreadFrom'
import {unreadInTitleFeature} from './unreadInTitle'
import {unsentFeature} from './unsent'
import {uploadNotesFeature} from './uploadNotes'
import {verifyPersonFeature} from './verifyPerson'
import {voiceFeature} from './voice'

/** One per line, by name, so that two added at once don't collide. When two renderers match the
 *  same message the later one wins, so the fallback comes first. */
export const features: AppExtension[] = [
  textFeature,
  codeColoursFeature,
  acceptInvitationsFeature,
  bridgedChatsFeature,
  captionsFeature,
  changeThisFeature,
  devicesFeature,
  emojiNamesFeature,
  extensionsFeature,
  facesFeature,
  groupingFeature,
  happeningsFeature,
  installFeature,
  keyboardFeature,
  linkPreviewsFeature,
  mediaFeature,
  mentionsFeature,
  repliesFeature,
  messageActionsFeature,
  messageLinksFeature,
  messageNotificationsFeature,
  newReactionsFeature,
  ownProfileFeature,
  partnerAwayFeature,
  peopleFeature,
  personFeature,
  pinsFeature,
  placesFeature,
  pullRequestsFeature,
  pushTestFeature,
  reactionsFeature,
  readingFeature,
  remindersFeature,
  rolesFeature,
  roomMarksFeature,
  roomWordsFeature,
  searchPeopleFeature,
  searchMessagesFeature,
  sharedFeature,
  shareTargetFeature,
  spacesFeature,
  startChatFeature,
  threadsFeature,
  timelineButtonsFeature,
  transcriptionFeature,
  unreadElsewhereFeature,
  unreadFromFeature,
  unreadInTitleFeature,
  unsentFeature,
  uploadNotesFeature,
  verifyPersonFeature,
  voiceFeature,
]
