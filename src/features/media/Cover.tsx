import type {FileOf} from '@/chat/api'
import {Blur} from './Blur'
import {hiddenWords, showWords} from './covered'

/** In place of a photo or video that its sender hid. What it lies in is the button or link. */
export const Cover = ({file}: {file: FileOf}) => (
  <>
    <Blur file={file} />
    <span className="cover">
      <span className="cover-why">{hiddenWords(file)}</span>
      <span className="cover-show">{showWords(file)}</span>
    </span>
  </>
)
