// Runs again for each file, and nothing else does that the files share. What happens in a test is noted, for when it fails, and so is what its engines do.
import {aroundEach, onTestFailed} from 'vitest'
import {filesHere, watchEngines} from './achat.ts'
import {startTimeline} from './shared.ts'

watchEngines()
aroundEach(async (run, {task}) => {
  const timeline = startTimeline()
  onTestFailed(() => console.error(`What happened in “${task.name}”, by seconds:\n${timeline.read()}\nBefore ${task.file.name}, this process ran: ${[...filesHere].filter(name => name !== task.file.name).join(', ') || 'nothing'}`))
  filesHere.add(task.file.name)
  await timeline.during(run)
})
