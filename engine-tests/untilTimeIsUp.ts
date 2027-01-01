import {beforeEach} from 'vitest'

beforeEach(({skip}) => skip(Date.now() > Number(process.env.AGAIN_UNTIL), 'the time for repeating is up'))
