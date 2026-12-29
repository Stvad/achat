import {expect, it} from 'vitest'
import type {ChatApi} from '@/chat/api'
import {standIn} from '@/chat/chat.testing'
import {bridgedChatsFeature, isWithFriend, makeDirect} from './bridgedChats'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {backgroundFacet} from '@/app/extensionPoints'

it('is for chats of two from the servers that the person named, and not for requests', () => {
  let which: Parameters<ChatApi['bridgedChats']['makeDirect']>[0] | undefined
  let servers: readonly string[] | null = null
  const stop = () => {}
  expect(makeDirect(standIn({invitations: {servers: () => servers}, bridgedChats: {makeDirect: given => { which = given; return stop }}}))).toBe(stop)
  expect(which!.from(), 'not known yet').toEqual([])
  servers = ['bridge.example.org']
  expect(which!.from()).toEqual(servers)
  const server = 'bridge.example.org'
  expect([{isOfTwo: true, isRequest: false}, {isOfTwo: false, isRequest: false}, {isOfTwo: true, isRequest: true}].map(chat => isWithFriend({server, ...chat}))).toEqual([true, false, false])
})

it('is out of reach for extensions', () => {
  expect(resolveFacetRuntimeSync(bridgedChatsFeature).read(backgroundFacet).map(({fixed}) => fixed)).toEqual([true])
})
