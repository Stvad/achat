// Runs again for each file, and nothing else does that the files share. Around each test: what happened in it is noted, for when it fails, and what its engines did.
import {aroundEach, onTestFailed} from 'vitest'
import {watchEngines} from './achat.ts'
import {startTimeline} from './shared.ts'

watchEngines()
aroundEach(async (run, {task}) => {
  const timeline = startTimeline()
  onTestFailed(() => console.error(`What happened in “${task.name}”, by seconds:\n${timeline.read()}`))
  await timeline.during(run)
})
