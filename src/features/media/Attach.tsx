import {useEffect, useRef, useState, useSyncExternalStore, type KeyboardEvent} from 'react'
import {useAnswering, useChat, useComposers} from '@/app/context'
import type {ChatApi} from '@/chat/api'
import {formatSize} from '../format'
import {createStaging, type Staged, type Staging} from './staging'

/** One for each sign-in, so nothing of one account is left for the next. */
const stagings = new WeakMap<ChatApi, Staging>()
const useStaging = () => {
  const chat = useChat()
  if (!stagings.has(chat)) stagings.set(chat, createStaging(chat))
  return stagings.get(chat)!
}

const Preview = ({staged: {file, url}}: {staged: Staged}) => {
  const [broken, setBroken] = useState(false)
  if (url && !broken && file.type.startsWith('image/')) return <img src={url} alt={file.name} onError={() => setBroken(true)} />
  if (url && !broken) return <video src={url} muted playsInline preload="metadata" aria-label={file.name} onError={() => setBroken(true)} />
  return <span className="staged-file"><b>{file.name}</b><small className="quiet">{formatSize(file.size)}</small></span>
}

const KeepPlace = ({roomId, disabled}: {roomId: string; disabled: boolean}) => {
  const {location} = useChat().attachments
  /** Null until it's known. */
  const [kept, setKept] = useState<boolean | null>(null)
  const [unsaved, setUnsaved] = useState(false)
  useEffect(() => {
    let left = false
    void location.isKept(roomId).then(keep => !left && setKept(keep))
    return () => { left = true }
  }, [location, roomId])
  return (
    <label className="keep-place">
      <input type="checkbox" checked={kept ?? false} disabled={disabled || kept === null} onChange={({target: {checked}}) => {
        setKept(checked)
        location.keep(roomId, checked).then(() => setUnsaved(false), () => setUnsaved(true))
      }} />
      <span>Include where it was taken{kept !== null && <small className="quiet">{unsaved ? 'This couldn’t be saved, so it holds only until you close achat.' : kept ? 'achat does this in this chat until you untick it.' : 'achat takes this out. Tick to keep it in this chat.'}</small>}</span>
    </label>
  )
}

const filesIn = (data: DataTransfer | null) => [...(data?.files ?? [])]
const holdsFiles = (event: DragEvent) => !!event.dataTransfer?.types.includes('Files')
const touch = matchMedia('(pointer: coarse)')

/** Files chosen, pasted or dropped are shown first, with room for a caption. */
export const Attach = ({roomId}: {roomId: string}) => {
  const staging = useStaging()
  const {items, caption, sending, error} = useSyncExternalStore(staging.subscribe, () => staging.of(roomId))
  const [dropping, setDropping] = useState(false)
  const dialog = useRef<HTMLDialogElement>(null)
  const sendButton = useRef<HTMLButtonElement>(null)
  const open = items.length > 0
  useEffect(() => {
    if (!open) dialog.current?.close()
    // Escape pressed twice closes it whatever the app says, so after sending, what's left has to show again.
    else if (!dialog.current?.open) {
      dialog.current?.showModal()
      sendButton.current?.focus() // or it would be on the button that removes the first file
    }
  }, [open, sending])

  const composers = useComposers()
  useEffect(() => {
    if (open || !caption) return
    composers.restore(roomId, {body: caption}, null)
    staging.setCaption(roomId, '')
  }, [composers, staging, roomId, open, caption])

  useEffect(() => {
    const onPaste = (event: ClipboardEvent) => {
      // Copied text can come with a picture of itself, for example from a word processor.
      if (event.clipboardData?.types.includes('text/plain')) return
      const files = filesIn(event.clipboardData)
      if (!files.length) return
      event.preventDefault()
      staging.add(roomId, files)
    }
    const onDragOver = (event: DragEvent) => {
      if (!holdsFiles(event)) return
      event.preventDefault() // or the browser opens the file in place of the app
      setDropping(true)
    }
    const onDragLeave = (event: DragEvent) => !event.relatedTarget && setDropping(false)
    const onDrop = (event: DragEvent) => {
      if (!holdsFiles(event)) return
      event.preventDefault()
      setDropping(false)
      staging.add(roomId, filesIn(event.dataTransfer))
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
  }, [staging, roomId])

  const {replyTo, answered} = useAnswering(roomId)
  const send = () => void staging.send(roomId, replyTo, answered)
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing || touch.matches) return
    event.preventDefault()
    send()
  }
  return (
    <>
      <label className="icon-button" title="Send photos or files">
        +
        <input type="file" multiple aria-label="Attach a file" onChange={event => {
          staging.add(roomId, [...(event.target.files ?? [])])
          event.target.value = ''
        }} />
      </label>
      {dropping && <div className="drop-here" aria-hidden>Drop to send</div>}
      <dialog className="sheet staging" ref={dialog} aria-label="Send files" onCancel={event => {
        // Closing follows from having no files. The dialog's own `close` event comes late, when others may have been chosen.
        event.preventDefault()
        // On a phone it's the back button, which is easily pressed by mistake.
        if (!sending && (!caption.trim() || confirm('Throw away what you wrote here?'))) staging.clear(roomId)
      }} onClose={event => {
        // The browser may close it whatever was answered. Then what's in it would be out of reach.
        if (staging.of(roomId).items.length && !event.currentTarget.open) event.currentTarget.showModal()
      }}>
        <ul>
          {items.map(item => (
            <li key={item.id}>
              <Preview staged={item} />
              <button className="staged-remove" aria-label={`Remove ${item.file.name}`} disabled={sending} onClick={() => staging.remove(roomId, item.id)}>×</button>
            </li>
          ))}
        </ul>
        {error && <p className="error" role="alert">{error}</p>}
        <textarea rows={1} value={caption} readOnly={sending} placeholder="Caption" aria-label="Caption" onChange={event => staging.setCaption(roomId, event.target.value)} onKeyDown={onKeyDown} />
        {items.some(({hasPlace}) => hasPlace) && <KeepPlace roomId={roomId} disabled={sending} />}
        <div className="staging-actions">
          <button className="chip" disabled={sending} onClick={() => staging.clear(roomId)}>Cancel</button>
          <button className="primary" ref={sendButton} disabled={sending} onClick={send}>{sending ? 'Sending…' : items.length > 1 ? `Send ${items.length}` : 'Send'}</button>
        </div>
      </dialog>
    </>
  )
}
