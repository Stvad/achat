import type {ReactElement} from 'react'
import {renderToStaticMarkup} from 'react-dom/server'
import {expect, it} from 'vitest'
import {toTrustIssue} from '@/chat/trust'
import {NotEncrypted} from './NotEncrypted'
import {QuoteWarning} from './QuoteWarning'
import {TrustNote} from './TrustNote'

const hasLock = (what: ReactElement) => renderToStaticMarkup(what).includes('class="open-lock"')
const issue = (code: 'sent_in_clear' | 'unsigned_device') => toTrustIssue({code, critical: true})!

it('has an open lock beside “Not encrypted”, over a chat, at a message and in a quote, and not beside other warnings', () => {
  expect(hasLock(<NotEncrypted room={{encrypted: false, invited: false}} />), 'over a chat').toBe(true)
  expect(hasLock(<NotEncrypted room={{encrypted: false, invited: false}} href="#/" />), 'over a thread').toBe(true)
  expect(hasLock(<TrustNote issue={issue('sent_in_clear')} />), 'at a message').toBe(true)
  expect(hasLock(<QuoteWarning issue={issue('sent_in_clear')} />), 'in a quote').toBe(true)
  expect(hasLock(<NotEncrypted room={{encrypted: null, invited: false}} />), 'while that isn’t known').toBe(false)
  expect(hasLock(<TrustNote issue={issue('unsigned_device')} />), 'another warning').toBe(false)
})

it('says only the words to a screen reader', () => {
  const said = document.createElement('div')
  said.innerHTML = renderToStaticMarkup(<NotEncrypted room={{encrypted: false, invited: false}} />)
  expect(said.querySelector('.open-lock')!.getAttribute('aria-hidden')).toBe('true')
  expect(said.textContent).toBe('Not encrypted')
})
