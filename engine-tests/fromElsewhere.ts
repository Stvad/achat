// What achat gets as if it came from another server. There's only one here.
import type {ChatApi} from '@/chat/api'
import type {Rule} from './network.ts'

/** What a bridge says of a chat, as mautrix's write it. Only a request has the mark. */
export const bridgeSays = ({bot = '@bot:localhost', isRequest = false, isOfTwo = false} = {}) => ({type: 'm.bridge', state_key: 'fi.mau.meta://facebook/7', content: {
  bridgebot: bot, protocol: {id: 'facebook', displayname: 'Facebook Messenger'}, channel: {id: '7', ...(isRequest && {'com.beeper.message_request': true})},
  ...(isOfTwo && {'com.beeper.room_type': 'dm'}),
}})

/** What achat does from its start for servers that somebody named (src/features/acceptInvitations.tsx and bridgedChats.ts, which need a page). */
export const goByOwnServers = ({invitations, bridgedChats}: ChatApi) => {
  invitations.acceptWhere(({server, bridged}) => !!invitations.servers()?.includes(server) && bridged?.isRequest === false)
  bridgedChats.makeDirect({from: () => invitations.servers() ?? [], accepts: ({isOfTwo, isRequest}) => isOfTwo && !isRequest})
}

interface Sync {rooms?: Record<string, {invite_state?: {type: string; state_key?: string; sender?: string; content?: Record<string, unknown>}[]}>}
/** Changes what each sync brings before achat hears of it. */
export const withSyncs = (change: (sync: Sync) => void): Rule =>
  async (request, send) => {
    const answer = await send(request)
    if (!request.url.includes('/sync?') || !answer.ok) return answer
    const sync = await answer.json() as Sync
    change(sync)
    return Response.json(sync)
  }

/** Has achat know accounts by other ids than the server does. `pairs`: what it is there, and here. */
export const renaming = (pairs: readonly (readonly [there: string, here: string])[]): Rule => {
  const inWords = (text: string, all: readonly (readonly [string, string])[]) => all.reduce((now, [from, to]) => now.replaceAll(from, to).replaceAll(encodeURIComponent(from), encodeURIComponent(to)), text)
  const back = pairs.map(([there, here]) => [here, there] as const)
  return async (request, send) => {
    const {method, headers, signal} = request
    const body = await request.text()
    const answer = await send(new Request(inWords(request.url, back), {method, headers, signal, ...(body && {body: inWords(body, back)})}))
    if (!answer.headers.get('content-type')?.includes('json')) return answer
    return new Response(inWords(await answer.text(), pairs), {status: answer.status, headers: {'content-type': 'application/json'}})
  }
}
