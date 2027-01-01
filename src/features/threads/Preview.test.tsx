import {renderToStaticMarkup} from 'react-dom/server'
import {expect, it} from 'vitest'
import type {ThreadEnd} from '@/chat/api'
import {LastReply} from './Preview'

const textOf = (last: Partial<ThreadEnd>) => {
  const shown = document.createElement('div')
  shown.innerHTML = renderToStaticMarkup(<LastReply last={{mine: false, senderName: 'Bea', words: 'believe me', trustIssue: null, ...last} as ThreadEnd} />)
  return shown
}

it('warns of a last reply that the server could have forged, before its words and apart from the name', () => {
  const warned = textOf({trustIssue: {text: 'Not encrypted', level: 'warning'}})
  expect(warned.textContent).toMatch(/^Not encrypted.*Bea believe me$/)
  expect(warned.querySelector('.thread-last')!.textContent).not.toContain('Not encrypted')
  expect(textOf({}).textContent).toBe('Bea believe me')
})
