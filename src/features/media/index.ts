import {actionsFacet, backgroundFacet, carriersFacet, composerActionsFacet, messageExtrasFacet, messageRenderersFacet, panelsFacet, plusMenuFacet, roomStatusFacet, settingsFacet, type PlusItem} from '@/app/extensionPoints'
import type {Message} from '@/chat/api'
import {Attach} from './Attach'
import {FileIcon, PhotoIcon} from './icons'
import {addHere, carryFiles, takeAllBack} from './addHere'
import {isCovered, uncover} from './covered'
import {canForward, FORWARD, Forward, openForward} from './Forward'
import {FileMessage, Picture, Upload, Video} from './Picture'
import {save} from '@/app/save'
import {bubbleWidthOf, frameOf, videoFrameOf} from './frame'
import {canOpen, openPdf} from './openPdf'
import {PhotoSetting} from './PhotoSize'
import {Behind, VideoSetting} from './VideoSize'
import {pictureId, Viewer} from './Viewer'
import './media.css'

const kind = (...kinds: string[]) => (message: Message) => kinds.includes(message.kind)

const attach = (id: string, label: string, Icon: PlusItem['Icon'], accept: string) =>
  plusMenuFacet.of({id, label, Icon, accept, onFiles: (files, roomId, chat) => addHere(chat, roomId, files)})

export const mediaFeature = [
  messageRenderersFacet.of({id: 'image', matches: kind('m.image', 'm.sticker'), Component: Picture, bubbleWidth: ({kind, attachment}) => (kind === 'm.sticker' ? null : bubbleWidthOf(frameOf(attachment!)))}),
  messageRenderersFacet.of({id: 'video', matches: kind('m.video'), Component: Video, bubbleWidth: ({attachment}) => bubbleWidthOf(videoFrameOf(attachment!))}),
  messageRenderersFacet.of({id: 'file', matches: kind('m.file'), Component: FileMessage}),
  messageExtrasFacet.of({id: 'upload', place: 'bottom', Component: Upload}),
  actionsFacet.of({about: 'message', id: 'forward', before: 'copy-link', after: 'copy-place', label: 'Forward', keys: 'f', applies: ({message}) => canForward(message), run: ({message}) => openForward(message)}),
  actionsFacet.of({about: 'message', id: 'uncover', before: 'open-file', after: 'forward', label: 'Show what’s hidden', applies: ({message}) => isCovered(message, pictureId(message)), run: ({message}) => uncover(pictureId(message))}),
  actionsFacet.of({about: 'message', id: 'open-file', before: 'save-file', after: 'forward', label: 'Open', applies: ({message}) => canOpen(message), run: ({message, chat}) => openPdf(() => chat.media(message))}),
  actionsFacet.of({
    about: 'message', id: 'save-file', before: 'copy-link', after: 'forward', label: 'Save', applies: ({message}) => !!message.attachment,
    run: async ({message, chat}) => void await save(await chat.media(message), message.attachment!.filename),
  }),
  panelsFacet.of({id: FORWARD, title: 'Forward to', Component: Forward}),
  panelsFacet.of({fixed: true, id: 'photo', title: 'Photo', Component: Viewer}),
  // Android may show its own pictures at once for these, and then leave out where they were taken.
  attach('photos', 'Photos and videos', PhotoIcon, 'image/*,video/*'),
  attach('files', 'File', FileIcon, ''),
  actionsFacet.of({
    about: 'openRoom', id: 'attach', searchWords: 'attach upload photos', label: 'Send files', group: 'Writing', keys: 'Mod+O',
    run: ({chat, roomId}) => {
      if (chat.room(roomId)?.replaced) throw new Error('This chat is closed, so nothing can be sent here.')
      if (!chat.identities.mayWrite(roomId)) throw new Error('Files can’t be sent from here until you answer that warning.')
      const input = document.createElement('input')
      input.type = 'file'
      input.multiple = true
      input.onchange = () => addHere(chat, roomId, [...input.files ?? []])
      input.click()
    },
  }),
  composerActionsFacet.of({id: 'attach-file', Component: Attach}),
  roomStatusFacet.of({id: 'videos-behind', Component: Behind}),
  settingsFacet.of({id: 'photo-size', Component: PhotoSetting}),
  settingsFacet.of({id: 'video-size', Component: VideoSetting}),
  carriersFacet.of({id: 'files', carry: carryFiles}),
  backgroundFacet.of({id: 'words-without-files', start: takeAllBack}),
]
