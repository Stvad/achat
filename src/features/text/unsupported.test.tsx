import {createElement} from 'react'
import {renderToStaticMarkup} from 'react-dom/server'
import {expect, it} from 'vitest'
import {messageRenderersFacet} from '@/app/extensionPoints'
import type {Message} from '@/chat/api'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {textFeature} from './index'

it.each([['poll', 'A poll achat can’t show yet.'], ['com.example.game', 'Something achat can’t show yet.']])('leaves a trace of what achat can’t show: %s', (body, words) => {
  const message = {kind: 'unsupported', body, caption: null} as Message
  const {Component} = resolveFacetRuntimeSync(textFeature).read(messageRenderersFacet).findLast(({matches}) => matches(message))!
  expect(renderToStaticMarkup(createElement(Component, {message}))).toContain(words)
})
