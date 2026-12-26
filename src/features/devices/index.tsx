import {settingsFacet} from '@/app/extensionPoints'
import {YourDevices} from './YourDevices'

export const devicesFeature = [
  settingsFacet.of({id: 'devices', Component: YourDevices}, {precedence: -1}), // right after recovery, which it leads to
]
