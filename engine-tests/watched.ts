// Around each test: what happened in it is noted, for when it fails. With LATE=<seed>, requests and answers are held back by chance, the same way for the same seed.
import {aroundEach, onTestFailed} from 'vitest'
import {startTimeline, withLateness} from './shared.ts'

const {LATE} = process.env
aroundEach(async (run, {task}) => {
  const timeline = startTimeline()
  onTestFailed(() => console.error(`What happened in “${task.name}”${LATE ? ` with LATE=${LATE}` : ''}, by seconds:\n${timeline.read()}`))
  await timeline.during(() => LATE ? withLateness(`${LATE} ${task.name}`, timeline.note, run) : run())
})
