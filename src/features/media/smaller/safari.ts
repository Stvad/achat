/** Every browser on an iPhone or iPad is one, too. */
export const isSafari = (): boolean => /AppleWebKit/.test(navigator.userAgent) && !/Chrom/.test(navigator.userAgent)

/** The decoders and encoders say nothing any more. In Safari that stays so until it's closed completely: after another app was in
 *  front while they were at work, not even a page that's loaded anew gets an answer (seen on an iPad, December 2026). */
export class Stuck extends Error {
  constructor() {
    super('It got stuck.')
  }
}

const ANSWER_MS = 3000
/** For what's usually known at once. */
export const soon = <Answer>(answer: Promise<Answer>): Promise<Answer> => {
  let timer: ReturnType<typeof setTimeout>
  return Promise.race([answer, new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Stuck()), ANSWER_MS) })]).finally(() => clearTimeout(timer))
}
