// Running several of package.json's scripts at once, for `pnpm check` and `pnpm quick`.
import {spawn} from 'node:child_process'

/** Prints what a task said only if it failed. */
export const run = (name, ...args) =>
  new Promise(resolve => {
    const started = performance.now()
    const child = spawn('pnpm', ['run', name, ...args], {stdio: ['ignore', 'pipe', 'pipe']})
    let output = ''
    child.stdout.on('data', chunk => (output += chunk))
    child.stderr.on('data', chunk => (output += chunk))
    child.on('close', code => {
      console.log(`${[name, ...args].join(' ')} ${code === 0 ? 'passed' : 'FAILED'} (${((performance.now() - started) / 1000).toFixed(1)}s)`)
      if (code !== 0) console.log(output)
      resolve({name, ok: code === 0})
    })
  })

/** `tasks` need the built app, so without it they don't run. */
export const buildThen = async tasks => {
  const build = await run('build')
  return build.ok ? [build, ...await Promise.all(tasks.map(task => run(...task)))] : [build]
}

/** The last line is always `<title>: PASS` or `<title>: FAIL (<tasks>)`: read that line, because
 *  a pipe reports the exit code of its last stage, not of this script. */
export const sumUp = (title, results) => {
  const failed = results.filter(({ok}) => !ok).map(({name}) => name)
  console.log(failed.length ? `${title}: FAIL (${failed.join(', ')})` : `${title}: PASS`)
  process.exitCode = failed.length ? 1 : 0
}
