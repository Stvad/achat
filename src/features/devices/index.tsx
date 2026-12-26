import {noticesFacet, screensFacet, settingsFacet, unlockWaysFacet} from '@/app/extensionPoints'
import {screenHref} from '@/app/route'
import {AnotherDevice} from './AnotherDevice'
import {Asked} from './Asked'
import {ANOTHER_DEVICE} from './screen'
import {YourDevices} from './YourDevices'

export const devicesFeature = [
  settingsFacet.of({id: 'devices', Component: YourDevices}, {precedence: -1}), // right after recovery, which it leads to
  screensFacet.of({id: ANOTHER_DEVICE, title: 'Use another device', Component: AnotherDevice}),
  unlockWaysFacet.of({id: ANOTHER_DEVICE, label: 'Use another device', href: screenHref(ANOTHER_DEVICE), applies: chat => chat.verification.canJoin()}),
  noticesFacet.of({id: 'asked-to-verify', Component: Asked}, {precedence: -1}), // it may be a warning
]
