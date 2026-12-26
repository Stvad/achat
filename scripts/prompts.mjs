// Asking questions in the terminal, for the setup scripts.
import {createInterface} from 'node:readline/promises'
import {Writable} from 'node:stream'

export const openPrompts = () => {
  let hidden = false
  const output = new Writable({write: (chunk, _encoding, done) => { if (!hidden) process.stdout.write(chunk); done() }})
  const terminal = createInterface({input: process.stdin, output, terminal: true})
  return {
    ask: async (question, fallback = '') => (await terminal.question(`${question}${fallback && ` [${fallback}]`}: `)).trim() || fallback,
    askSecret: async question => {
      process.stdout.write(`${question} (not shown): `)
      hidden = true
      const answer = (await terminal.question('')).trim()
      hidden = false
      process.stdout.write('\n')
      return answer
    },
    close: () => terminal.close(),
  }
}

export const readIds = text => text.split(/[\s,]+/).filter(Boolean)
