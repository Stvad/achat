import {useChatData, useFacet} from '../context'
import {unlockWaysFacet, type UnlockWay} from '../extensionPoints'

const Way = ({way: {label, href, applies}}: {way: UnlockWay}) => useChatData(applies, [applies]) && <a className="chip" href={href}>{label}</a>

export const UnlockWays = () => useFacet(unlockWaysFacet).map(way => <Way key={way.id} way={way} />)
