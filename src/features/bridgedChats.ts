// Chats of two that a bridge of the person's own brings from elsewhere are like other direct chats: under People, and they notify.
import {backgroundFacet} from '@/app/extensionPoints'
import type {BridgedChat, ChatApi} from '@/chat/api'

/** Elsewhere, a message request waits in a folder of its own and makes no sound, also after somebody looked at it. Once it's answered, the bridge
 *  says that it's a chat. */
export const isWithFriend = ({isOfTwo, isRequest}: BridgedChat) => isOfTwo && !isRequest

export const makeDirect = ({bridgedChats, invitations}: ChatApi) => bridgedChats.makeDirect({from: () => invitations.servers() ?? [], accepts: isWithFriend})

export const bridgedChatsFeature = backgroundFacet.of({fixed: true, id: 'bridged-chats', start: makeDirect})
