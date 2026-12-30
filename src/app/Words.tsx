import type {RoomWords} from './extensionPoints'
import {MarkSign} from './MarkSign'

export const Words = ({says: {mark, label, text}}: {says: RoomWords}) => (
  <>{mark && <><MarkSign mark={mark} /> </>}{label && <><b>{label}{text && ':'}</b> </>}{text}</>
)
