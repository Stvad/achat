import {keptSize} from '../media/keptSize'

const choice = keptSize<'on' | 'off'>('achat.link-previews', ['on', 'off'], 'on')
/** Whether achat looks at links that one writes here. What comes with others' messages shows either way: that asks nobody. */
export const areOn = () => choice.read() === 'on'
/** False if the device has no room for it. */
export const turn = (isOn: boolean) => choice.save(isOn ? 'on' : 'off')
