import {useChat} from '@/app/context'
import {settingsFacet} from '@/app/extensionPoints'
import {SettingsSection} from '@/app/SettingsSection'
import type {UploadNote, UploadTry} from '@/chat/api'
import {formatSize} from './format'
import {NotificationNotes} from './notificationNotes'

const seconds = (ms: number) => `${(ms / 1000).toFixed(1)} s`

const outcomeOf = ({size, tries, end}: UploadNote) => {
  const how = end === 'sent' ? 'sent' : end === 'cancelled' ? 'cancelled' : 'not sent'
  return `${formatSize(size)}, ${how} after ${tries} ${tries === 1 ? 'try' : 'tries'}`
}
const tryText = ({sent, sendMs, answerMs, status}: UploadTry) =>
  `${formatSize(sent)} out in ${seconds(sendMs)}, ${status === null || answerMs === null ? 'no answer' : `answer ${status} after ${seconds(answerMs)}`}`
const detailsOf = ({prepareMs, last}: UploadNote) =>
  [...prepareMs === null ? [] : [`Prepared in ${seconds(prepareMs)}`], ...last.map(tryText)].join('; ')

const LastUploads = () => {
  const {uploads} = useChat()
  return <SettingsSection title="Sending files"><NotificationNotes title="Last uploads" about="If a photo or video was slow or didn’t get through, this can help to find out why." read={async () => ({notes: uploads.notes()})} outcomeOf={outcomeOf} detailsOf={detailsOf} /></SettingsSection>
}

export const uploadNotesFeature = settingsFacet.of({id: 'last-uploads', Component: LastUploads})
