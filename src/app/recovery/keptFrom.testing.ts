import {inspect} from 'node:util'
import {vi} from 'vitest'

/** Listens to the console from now on. What it returns says where on this page a recovery key can be found that nobody may keep. */
export const watchForKeys = () => {
  const said = (['log', 'info', 'debug', 'warn', 'error'] as const).map(how => vi.spyOn(console, how).mockImplementation(() => {}))
  const everywhere = () => ({
    localStorage: JSON.stringify({...localStorage}), sessionStorage: JSON.stringify({...sessionStorage}), address: decodeURIComponent(location.href), history: JSON.stringify(history.state), title: document.title,
    console: said.flatMap(({mock}) => mock.calls).map(all => inspect(all, {depth: null, maxStringLength: null, breakLength: Infinity})).join('\n'),
  })
  return (key: string) => Object.entries(everywhere()).filter(([, text]) => [key, key.replaceAll(' ', '')].some(form => text.includes(form))).map(([place]) => place)
}
