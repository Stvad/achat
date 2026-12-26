/** Plays nothing, but says what a real one would. */
export class FakeAudio extends EventTarget {
  paused = true
  duration = NaN
  currentTime = 0
  playbackRate = 1
  defaultPlaybackRate = 1
  broken = false
  #src = ''
  get src() { return this.#src }
  set src(value: string) {
    this.#src = value
    this.load()
  }
  load() {
    this.paused = true
    this.currentTime = 0
    this.duration = NaN
    this.playbackRate = this.defaultPlaybackRate
  }
  removeAttribute() { this.#src = '' }
  async play() {
    if (!this.#src) return void (this.paused = false)
    if (this.broken) throw new DOMException('no', 'NotSupportedError')
    this.paused = false
    this.duration = 10
    this.dispatchEvent(new Event('loadedmetadata'))
    this.dispatchEvent(new Event('play'))
  }
  pause() {
    if (this.paused) return
    this.paused = true
    this.dispatchEvent(new Event('pause'))
  }
  reach(seconds: number) {
    this.currentTime = seconds
    this.dispatchEvent(new Event('timeupdate'))
  }
}
