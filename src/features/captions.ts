import {ask} from '@/app/ask'
import {actionsFacet, composerModesFacet, type Subjects} from '@/app/extensionPoints'
import {EDIT_CAPTION, rewrite} from './messageActions'

const applies = ({message, chat}: Subjects['message']) => message.caption !== null && chat.changes.canCaption(message)

/** Changing the text that went with a file, your own transcripts included. */
export const captionsFeature = [
  actionsFacet.of({
    about: 'message', id: 'edit-caption', before: 'copy', after: 'edit', label: 'Edit text', keys: 'e', applies,
    run: at => rewrite(EDIT_CAPTION, at),
  }),
  composerModesFacet.of({id: 'edit-caption', send: (text, message, chat) => chat.changes.setCaption(message, text)}),
  actionsFacet.of({about: 'message', id: 'remove-caption', label: 'Remove text', destructive: true, applies, run: async ({message, chat}) => {
    if (await ask(() => (chat.changes.canCaption(message) ? {title: 'Remove this text for everyone?', about: ['The file itself stays.'], yes: 'Remove text', isForGood: true} : null))) await chat.changes.setCaption(message, null)
  }}),
]
