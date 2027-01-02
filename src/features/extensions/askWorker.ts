const LONGEST_MS = 20_000

/** Asks a worker of its own one thing, and ends it with the answer, or with null if none came. Gives what calls it off. */
export const askWorker = <Answer,>(start: () => Worker, asked: unknown, answer: (answer: Answer | null) => void, otherwise: string): (() => void) => {
  let worker: Worker
  try {
    worker = start()
  } catch (error) {
    console.warn(otherwise, error)
    answer(null)
    return () => {}
  }
  const end = () => {
    clearTimeout(timer)
    worker.terminate()
  }
  const settle = (data: Answer | null) => {
    end()
    answer(data)
  }
  const giveUp = (why: string) => {
    console.warn(otherwise, why)
    settle(null)
  }
  const timer = setTimeout(giveUp, LONGEST_MS, 'It took too long')
  worker.onmessage = ({data}: MessageEvent<Answer | null>) => settle(data)
  worker.onerror = ({message}) => giveUp(message)
  worker.postMessage(asked)
  return end
}
