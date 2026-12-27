import {useEffect, useRef} from 'react'
import {useChat} from '@/app/context'
import type {FileOf} from '@/chat/api'

/** What its sender gave as a few smudges of colour, if anything. */
export const Blur = ({file}: {file: Pick<FileOf, 'attachment'>}) => {
  const chat = useChat()
  const canvas = useRef<HTMLCanvasElement>(null)
  const blurhash = file.attachment?.blurhash
  useEffect(() => {
    const blur = chat.attachments.blur(file)
    if (!blur || !canvas.current) return
    Object.assign(canvas.current, {width: blur.width, height: blur.height})
    canvas.current.getContext('2d')?.putImageData(blur, 0, 0)
    // The rest of the file has no part in it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chat, blurhash])
  return blurhash ? <canvas ref={canvas} aria-hidden /> : null
}
