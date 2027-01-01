// Around each test: what happened in it is noted, for when it fails.
import {aroundEach, onTestFailed} from 'vitest'
import './homeserver.ts' // its requests are for a real one only
import {startTimeline} from './shared.ts'

aroundEach(async (run, {task}) => {
  const timeline = startTimeline()
  onTestFailed(() => console.error(`What happened in “${task.name}”, by seconds:\n${timeline.read()}`))
  await timeline.during(run)
})
