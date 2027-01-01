// Each copy of a file goes through its tests in an order of its own. In the same one, those at the end would never get their turn before the time is up.
import {TestRunner} from 'vitest'

export default class extends TestRunner {
  onBeforeRunFiles() {
    this.config.sequence.seed = Math.floor(Math.random() * 1e9)
  }
}
