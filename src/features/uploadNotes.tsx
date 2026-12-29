import {useChat} from '@/app/context'
import {settingsFacet} from '@/app/extensionPoints'
import {SettingsSection} from '@/app/SettingsSection'
import type {UploadNote, UploadTry} from '@/chat/api'
import {formatSize} from './format'
import {NotificationNotes} from './notificationNotes'

const seconds = (ms: number) => `${(ms / 1000).toFixed(1)} s`

const outcomeOf = ({size, tries, end}: UploadNote) =>
  `${formatSize(size)}, ${end ?? 'not sent'} after ${tries} ${tries === 1 ? 'try' : 'tries'}`
const tryText = ({sent, sendMs, answerMs, status}: UploadTry) =>
  `${formatSize(sent)} out in ${seconds(sendMs)}, ${answerMs === null ? 'no answer' : `answer ${status} after ${seconds(answerMs)}`}`
const detailsOf = ({readyMs, storedMs, last}: UploadNote) =>
  [...readyMs === null ? [] : [`Ready after ${seconds(readyMs)}`], ...storedMs === null ? [] : [`stored and encrypted after ${seconds(storedMs)} more`], ...last.map(tryText)].join('; ')

const LastUploads = () => {
  const {uploads} = useChat()
  return <SettingsSection title="Sending files"><NotificationNotes title="Last uploads" about="The last that were large or failed. If a video was slow or didn’t get through, this can help to find out why." read={async () => ({notes: uploads.notes()})} outcomeOf={outcomeOf} detailsOf={detailsOf} /></SettingsSection>
}

export const uploadNotesFeature = settingsFacet.of({id: 'last-uploads', Component: LastUploads})
