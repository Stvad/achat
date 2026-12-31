import {useEffect, useRef, useState, useSyncExternalStore, type KeyboardEvent} from 'react'
import {useAnswering, useChat} from '@/app/context'
import {GoesAsTyped} from '@/app/Instead'
import {isComposing, isOnlyTouched, isToSend} from '@/app/shortcuts'
import {useLasting} from '@/app/useLasting'
import {dropSecondTap, SECOND_TAP_MS, useSettled} from '@/app/settled'
import {useSuggestions} from '@/app/useSuggestions'
import {formatSize} from '../format'
import {isHidden, shownName} from '../keptFile'
import {TellsEveryone} from '../tellsEveryone'
import {addHere, takeBack} from './addHere'
import {PhotoSizes} from './PhotoSize'
import {StuckNote, VideoSizes} from './VideoSize'
import {inDialog, isBeingMade, stagingOf, type Staged, type Unkept} from './staging'

/** iPhones and iPads load no picture of a video that only waits. So it plays until there is one, which can be later than its sound. */
const showPicture = (video: HTMLVideoElement | null) => {
  if (!video || !('requestVideoFrameCallback' in video)) return
  video.requestVideoFrameCallback(() => video.pause())
  video.play().catch((error: unknown) => {
    // In Low Power Mode. A jump is enough for most videos, but could take away the picture of one that did play.
    if ((error as Error).name === 'NotAllowedError') video.currentTime = 0.001
  })
}

const Preview = ({staged: {file, url}}: {staged: Staged}) => {
  const [broken, setBroken] = useState(false)
  if (isHidden(file)) return <span className="staged-file"><b>{shownName(file)}</b><small className="quiet">Others see it after a tap.</small></span>
  if (url && !broken && file.type.startsWith('image/')) return <img src={url} alt={shownName(file)} onError={() => setBroken(true)} />
  if (url && !broken) return <video ref={showPicture} src={url} muted playsInline preload="metadata" aria-label={shownName(file)} onError={() => setBroken(true)} onLoadedData={({currentTarget}) => {
    // Only sound, or pictures that this browser can't show. When just the metadata is there, Safari can say 0 of any video.
    if (!currentTarget.videoWidth) setBroken(true)
  }} />
  return <span className="staged-file"><b>{shownName(file)}</b><small className="quiet">{formatSize(file.size)}</small></span>
}

/** What to do with files that say where they were taken, or may do so. */
const Places = ({roomId, items, disabled}: {roomId: string; items: readonly Staged[]; disabled: boolean}) => {
  const chat = useChat()
  const {location} = chat.attachments
  /** Null until it's known. */
  const [kept, setKept] = useState<boolean | null>(null)
  /** It kept places at some time while this was open, so the box stays for changing it back. */
  const [wasKept, setWasKept] = useState(false)
  const [unsaved, setUnsaved] = useState(false)
  useEffect(() => {
    let left = false
    void location.isKept(roomId).then(keep => {
      if (left) return
      setKept(keep)
      setWasKept(was => was || keep)
    })
    return () => { left = true }
  }, [location, roomId, disabled]) // after sending failed too, because another device may have changed it
  const unclear = items.filter(({place}) => place === 'unclear')
  const several = unclear.length > 1
  return (
    <>
      {(wasKept || items.some(({place}) => place === 'known')) && (
        <label className="staged-option">
          <input type="checkbox" checked={kept ?? false} disabled={disabled || kept === null} onChange={({target: {checked}}) => {
            setKept(checked)
            setWasKept(was => was || checked)
            location.keep(roomId, checked).then(() => setUnsaved(false), () => setUnsaved(true))
          }} />
          Include location in this chat
        </label>
      )}
      {unsaved && <p className="quiet" role="status">This couldn’t be saved, so it holds only until you close achat.</p>}
      {kept === false && unclear.length > 0 && (
        <label className="keep-place">
          <input type="checkbox" checked={unclear.every(({evenWithPlace}) => evenWithPlace)} disabled={disabled} onChange={({target: {checked}}) => stagingOf(chat).setEvenWithPlace(roomId, checked)} />
          <span>Send anyway<small className="quiet">{unclear.map(({file}) => shownName(file)).join(', ')} may say where {several ? 'they were' : 'it was'} taken, and achat can’t take that out.</small></span>
        </label>
      )}
    </>
  )
}

const UNKEPT: Record<Unkept, string> = {
  size: 'too large to be kept on this device',
  device: 'not kept on this device, which may be full',
}
/** Everything else is still there after achat closes, so it has to say so where that isn't so. */
const FilesNotKept = ({items}: {items: readonly Staged[]}) => (Object.keys(UNKEPT) as Unkept[]).map(why => {
  const names = items.filter(({unkept}) => unkept === why).map(({file}) => shownName(file))
  return names.length > 0 && <p key={why} className="error" role="alert">{names.join(', ')} {names.length > 1 ? 'are' : 'is'} {UNKEPT[why]}. Send {names.length > 1 ? 'them' : 'it'} before you close achat.</p>
})

/** What the shell says about it is behind the dialog. */
const CaptionNotKept = () => {
  const {texts} = useChat().drafts
  return !useSyncExternalStore(texts.subscribe, texts.areKept) && <p className="error" role="alert">What you’re writing isn’t kept on this device, which may be full. Send it before you close achat.</p>
}

const filesIn = (data: DataTransfer | null) => [...(data?.files ?? [])]
const holdsFiles = (event: DragEvent) => !!event.dataTransfer?.types.includes('Files')
const CONVERSATIONS = '.conversation, .thread'

const PATIENCE_MS = 500
const waitsFor = (items: readonly Staged[]) => `You can send this once ${items.map(({file}) => `“${shownName(file)}”`).join(', ')} ${items.length > 1 ? 'are' : 'is'} on the way.`

/** Files chosen, pasted or dropped are shown first, with room for a caption. */
export const Attach = ({roomId}: {roomId: string}) => {
  const chat = useChat()
  const staging = stagingOf(chat)
  const stage = useSyncExternalStore(staging.subscribe, () => staging.of(roomId))
  const {caption, mentions, sending, checking, behind, going, size, photoSize, error} = stage
  const items = inDialog(stage)
  /** What's in here was added while others go out, and has to wait for them. */
  const isNext = behind === 'added' && sending
  /** Too late to change what goes out. */
  const underway = sending && !checking && !isNext
  const showsChecking = useLasting(items.some(item => !item.isChecked && !isBeingMade(item)), PATIENCE_MS) && !underway
  /** Where to say so, while files are held over it. */
  const [dropping, setDropping] = useState<DOMRect | null>(null)
  const dialog = useRef<HTMLDialogElement>(null)
  const sendButton = useRef<HTMLButtonElement>(null)
  const captionBox = useRef<HTMLTextAreaElement>(null)
  const suggestions = useSuggestions(roomId, captionBox, {
    text: caption, setText: text => staging.setCaption(roomId, text), mention: staging.mention, readOnly: sending,
  })
  const {leave} = suggestions
  /** Send, the last time. */
  const pressed = useRef<Parameters<typeof dropSecondTap>[0]>(null)
  /** When Enter or Tab took a suggestion, if no other key came since. */
  const tookAt = useRef(-Infinity)
  const open = items.length > 0
  const settled = useSettled<HTMLUListElement>()
  useEffect(() => {
    if (!open) {
      if (behind && dialog.current?.open && pressed.current) dropSecondTap(pressed.current) // the text box is there at once
      dialog.current?.close()
      leave() // or the next caption would have the cursor of this one
    } else if (!dialog.current?.open) {
      // Escape pressed twice closes it whatever the app says, so after sending, what's left has to show again.
      dialog.current?.showModal()
      // With a keyboard, so that the first space typed isn't a press of a button. On a phone the caption would bring up its keyboard, over the picture.
      if (isOnlyTouched()) return sendButton.current?.focus()
      const box = captionBox.current!
      box.focus()
      box.setSelectionRange(box.value.length, box.value.length)
    }
  }, [open, behind, sending, leave])

  useEffect(() => takeBack(chat, roomId), [chat, roomId, open, caption])

  useEffect(() => {
    /** A thread can be open beside its room. What happens outside both is meant for the thread, which was opened last, unless a page is over that. */
    const isHere = ({target}: Event) => {
      const at = target instanceof Element ? target.closest(CONVERSATIONS) : null
      return (at ?? [...document.querySelectorAll<HTMLElement>(CONVERSATIONS)].findLast(({inert}) => !inert)) === dialog.current!.closest(CONVERSATIONS)
    }
    const onPaste = (event: ClipboardEvent) => {
      if (!isHere(event)) return
      // Copied text can come with a picture of itself, for example from a word processor.
      if (event.clipboardData?.types.includes('text/plain')) return
      const files = filesIn(event.clipboardData)
      if (!files.length) return
      event.preventDefault()
      addHere(chat, roomId, files)
    }
    const onDragOver = (event: DragEvent) => {
      if (!holdsFiles(event)) return
      event.preventDefault() // or the browser opens the file in place of the app
      setDropping(isHere(event) ? dialog.current!.closest(CONVERSATIONS)!.getBoundingClientRect() : null)
    }
    const onDragLeave = (event: DragEvent) => !event.relatedTarget && setDropping(null)
    const onDrop = (event: DragEvent) => {
      if (!holdsFiles(event)) return
      event.preventDefault()
      setDropping(null)
      if (isHere(event)) addHere(chat, roomId, filesIn(event.dataTransfer))
    }
    document.addEventListener('paste', onPaste)
    document.addEventListener('dragover', onDragOver)
    document.addEventListener('dragleave', onDragLeave)
    document.addEventListener('drop', onDrop)
    return () => {
      document.removeEventListener('paste', onPaste)
      document.removeEventListener('dragover', onDragOver)
      document.removeEventListener('dragleave', onDragLeave)
      document.removeEventListener('drop', onDrop)
    }
  }, [chat, roomId])

  const {replyTo, answered} = useAnswering(roomId)
  const send = () => void staging.send(roomId, replyTo, answered)
  const onKeyDown = (event: KeyboardEvent) => {
    if (isComposing(event.nativeEvent)) return
    const isSecond = event.timeStamp - tookAt.current < SECOND_TAP_MS
    const isTaken = suggestions.onKey(event)
    tookAt.current = isTaken ? event.timeStamp : -Infinity
    if (isTaken || !isToSend(event)) return
    event.preventDefault()
    if (!event.repeat && !isSecond) send() // it may have been pressed to choose the file
  }
  /** The focus is on a button if nothing said yet that there's a keyboard. What's typed then is for the caption: a space would press Send. */
  const onKeyOutside = (event: KeyboardEvent) => {
    const {key, ctrlKey, metaKey, target} = event
    if (!(target instanceof HTMLButtonElement) || isComposing(event.nativeEvent)) return
    if (key.length === 1 && key !== ' ' && !ctrlKey && !metaKey) captionBox.current!.focus() // and the browser writes it there
    else if (target === sendButton.current && (ctrlKey || metaKey) && isToSend(event)) {
      event.preventDefault()
      if (!event.repeat) send()
    }
  }
  return (
    <>
      {dropping && <div className="drop-here" style={{top: dropping.top, left: dropping.left, width: dropping.width, height: dropping.height}} aria-hidden>Drop to send</div>}
      <dialog className="sheet staging" ref={dialog} aria-label="Send files" onKeyDown={event => {
        if (event.key === 'Escape' && event.repeat) event.preventDefault() // held down since it put the suggestions away
        onKeyOutside(event)
      }} onCancel={event => {
        if (event.target !== event.currentTarget) return // React brings along that of a sheet that was opened from in here
        // Closing follows from having no files. The dialog's own `close` event comes late, when others may have been chosen.
        event.preventDefault()
        // Also with the focus elsewhere in here, or by a phone's own way back.
        if (suggestions.putAway()) return
        if (sending && behind) staging.putAway(roomId)
        else if (!underway) staging.clear(roomId)
      }} onClose={event => {
        if (event.target !== event.currentTarget) return
        // The browser may close it whatever was answered. Then what's in it would be out of reach.
        if (inDialog(staging.of(roomId)).length && !event.currentTarget.open) event.currentTarget.showModal()
      }}>
        <ul className="staged-files" {...settled}>
          {items.map(item => (
            <li key={item.id}>
              <Preview staged={item} />
              <button className="staged-remove" aria-label={`Remove ${shownName(item.file)}`} disabled={underway} onClick={() => staging.remove(roomId, item.id)}>×</button>
            </li>
          ))}
        </ul>
        {items.map(({id, refused}) => refused && <p key={id} className="error" role="alert">{refused}</p>)}
        <FilesNotKept items={items.filter(({refused}) => !refused)} />
        {caption && <CaptionNotKept />}
        {error && <p className="error" role="alert">{error}</p>}
        <div className="staged-options">
          <PhotoSizes roomId={roomId} items={items} size={photoSize} disabled={underway || isNext} />
          <VideoSizes roomId={roomId} items={items} size={size} disabled={underway || isNext} />
          <StuckNote items={items} />
          {items.some(({place}) => place !== 'none') && <Places roomId={roomId} items={items} disabled={sending} />}
        </div>
        {isNext && <p className="quiet" role="status">{waitsFor(stage.items.filter(({id}) => going.includes(id)))}</p>}
        <div className="staged-caption" hidden={isNext} onClick={event => {
          // Under what was offered are the files, with the buttons that take them out.
          if ((event.target as Element).closest('[role=option]')) dropSecondTap(event)
        }}>
          {suggestions.list}
          <textarea ref={captionBox} rows={1} {...suggestions.field} placeholder="Caption" aria-label="Caption" onKeyDown={onKeyDown} />
        </div>
        {!isNext && <TellsEveryone roomId={roomId} text={caption} mentions={mentions} />}
        {!isNext && <GoesAsTyped roomId={roomId} text={caption} mentions={mentions} />}
        <div className="staging-actions">
          <button className="chip" disabled={underway} onClick={() => staging.clear(roomId)}>Cancel</button>
          {showsChecking && <small className="quiet" role="status">Checking…</small>}
          <button className="primary" ref={sendButton} disabled={sending} onClick={event => {
            const {timeStamp, clientX, clientY} = event
            pressed.current = {timeStamp, clientX, clientY}
            send()
          }}>{sending && !isNext ? 'Sending…' : items.length > 1 ? `Send ${items.length}` : 'Send'}</button>
        </div>
      </dialog>
    </>
  )
}
