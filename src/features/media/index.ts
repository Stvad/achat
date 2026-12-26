import {composerActionsFacet, messageActionsFacet, messageExtrasFacet, messageRenderersFacet, panelsFacet} from '@/app/extensionPoints'
import type {Message} from '@/chat/api'
import {Attach} from './Attach'
import {canForward, FORWARD, Forward, openForward} from './Forward'
import {FileMessage, Picture, Upload, Video} from './Picture'
import {save} from '@/app/save'
import {Viewer} from './Viewer'
import './media.css'

const kind = (...kinds: string[]) => (message: Message) => kinds.includes(message.kind)

export const mediaFeature = [
  messageRenderersFacet.of({id: 'image', matches: kind('m.image', 'm.sticker'), Component: Picture}),
  messageRenderersFacet.of({id: 'video', matches: kind('m.video'), Component: Video}),
  messageRenderersFacet.of({id: 'file', matches: kind('m.file'), Component: FileMessage}),
  messageExtrasFacet.of({id: 'upload', place: 'bottom', Component: Upload}),
  messageActionsFacet.of({
    id: 'save-file', label: 'Save', applies: ({attachment}) => !!attachment,
    run: async (message, {chat}) => save(await chat.media(message), message.attachment!.filename),
  }),
  messageActionsFacet.of({id: 'forward', label: 'Forward', applies: canForward, run: openForward}),
  panelsFacet.of({id: FORWARD, title: 'Forward to', Component: Forward}),
  panelsFacet.of({id: 'photo', title: 'Photo', Component: Viewer}),
  composerActionsFacet.of({id: 'attach-file', Component: Attach}),
]
