import {codeColoursFacet} from '@/app/extensionPoints'
import {createColours} from './colours'

export const codeColoursFeature = [codeColoursFacet.of({id: 'code-colours', find: createColours()})]
