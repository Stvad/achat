import {RuleTester} from 'eslint'
import tseslint from 'typescript-eslint'
import {describe, it} from 'vitest'
import plugin from '../eslint-rules/whole-chat.js'

RuleTester.describe = describe
RuleTester.it = it
const tester = new RuleTester({languageOptions: {parser: tseslint.parser}})
const errors = [{message: /standIn/}]

tester.run('a chat in a test', plugin.rules['whole-chat'], {
  valid: [
    'const chat = standIn({rooms: () => []})', 'const reminders: ChatApi["reminders"] = make({} as unknown as ChatCore)', 'const chat = limited as ChatApi',
    'const send = vi.fn<ChatApi["places"]["send"]>()', 'const message = {id: "1"} as Message',
  ],
  invalid: ['{} as unknown as ChatApi', '{} as ChatApi', '{people} as unknown as Pick<ChatApi, "people">', '{addCaption} as unknown as ChatApi["changes"]', 'given as any as ChatApi', 'given as never as Partial<ChatApi>']
    .map(cast => ({code: `const chat = (${cast})`, errors})),
})
