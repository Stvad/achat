import {useCallback, useEffect, useRef, useState, type KeyboardEvent} from 'react'
import {useChat} from '@/app/context'
import {formatSize} from './frame'

interface Staged {
  id: number
  file: File
  url: string | null
}
let count = 0
const stage = (file: File): Staged => ({id: ++count, file, url: /^(image|video)\//.test(file.type) ? URL.createObjectURL(file) : null})
const release = (items: readonly Staged[]) => items.forEach(({url}) => url && URL.revokeObjectURL(url))

const Preview = ({staged: {file, url}}: {staged: Staged}) => {
  const [broken, setBroken] = useState(false)
  if (url && !broken && file.type.startsWith('image/')) return <img src={url} alt={file.name} onError={() => setBroken(true)} />
  if (url && !broken) return <video src={url} muted playsInline preload="metadata" aria-label={file.name} onError={() => setBroken(true)} />
  return <span className="staged-file"><b>{file.name}</b><small className="quiet">{formatSize(file.size)}</small></span>
}

const filesIn = (data: DataTransfer | null) => [...(data?.files ?? [])]
const holdsFiles = (event: DragEvent) => !!event.dataTransfer?.types.includes('Files')
const touch = matchMedia('(pointer: coarse)')

/** Files chosen, pasted or dropped are shown first, with room for a caption. */
export const Attach = ({roomId}: {roomId: string}) => {
  const chat = useChat()
  const [staged, setStaged] = useState<readonly Staged[]>([])
  const [caption, setCaption] = useState('')
  const [sending, setSending] = useState(false)
  const [error, setError] = useState('')
  const [dropping, setDropping] = useState(false)
  const dialog = useRef<HTMLDialogElement>(null)

  const add = useCallback((files: readonly File[]) => {
    if (files.length) setStaged(before => [...before, ...files.map(stage)])
  }, [])
  const open = staged.length > 0
  useEffect(() => {
    if (!open) dialog.current?.close()
    // Escape pressed twice closes it whatever the app says, so after sending, what's left has to show again.
    else if (!dialog.current?.open) dialog.current?.showModal()
  }, [open, sending])

  useEffect(() => {
    const onPaste = (event: ClipboardEvent) => {
      // Copied text can come with a picture of itself, for example from a word processor.
      if (event.clipboardData?.types.includes('text/plain')) return
      const files = filesIn(event.clipboardData)
      if (!files.length) return
      event.preventDefault()
      add(files)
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
      add(filesIn(event.dataTransfer))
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
  }, [add])

  const reset = () => {
    release(staged)
    setStaged([])
    setCaption('')
    setError('')
  }
  const send = async () => {
    if (sending) return
    setSending(true)
    setError('')
    let left = staged
    try {
      while (left.length) {
        // One after the other keeps their order. The caption goes under the last.
        await chat.attachments.send(roomId, {file: left[0].file, caption: left.length === 1 ? caption.trim() : undefined})
        release(left.slice(0, 1))
        left = left.slice(1)
      }
      setCaption('')
    } catch (e) {
      setError((e as Error).message)
    }
    setStaged(left)
    setSending(false)
  }
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing || touch.matches) return
    event.preventDefault()
    void send()
  }
  return (
    <>
      <label className="icon-button" title="Send photos or files">
        +
        <input type="file" multiple aria-label="Attach a file" onChange={event => {
          add([...(event.target.files ?? [])])
          event.target.value = ''
        }} />
      </label>
      {dropping && <div className="drop-here" aria-hidden>Drop to send</div>}
      <dialog className="sheet staging" ref={dialog} aria-label="Send files" onCancel={event => {
        // Closing follows from having no files. The dialog's own `close` event comes late, when others may have been chosen.
        event.preventDefault()
        if (!sending) reset()
      }}>
        <ul>
          {staged.map(item => (
            <li key={item.id}>
              <Preview staged={item} />
              <button className="staged-remove" aria-label={`Remove ${item.file.name}`} disabled={sending} onClick={() => {
                release([item])
                setStaged(staged.filter(({id}) => id !== item.id))
              }}>×</button>
            </li>
          ))}
        </ul>
        {error && <p className="error" role="alert">{error}</p>}
        <textarea rows={1} value={caption} placeholder="Caption" aria-label="Caption" onChange={event => setCaption(event.target.value)} onKeyDown={onKeyDown} />
        <div className="staging-actions">
          <button className="chip" disabled={sending} onClick={reset}>Cancel</button>
          <button className="primary" autoFocus disabled={sending} onClick={() => void send()}>{sending ? 'Sending…' : staged.length > 1 ? `Send ${staged.length}` : 'Send'}</button>
        </div>
      </dialog>
    </>
  )
}
