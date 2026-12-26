import {useFacet} from '../context'
import {unlockWaysFacet} from '../extensionPoints'

export const UnlockWays = () => useFacet(unlockWaysFacet).map(({id, label, href}) => <a key={id} className="chip" href={href}>{label}</a>)
