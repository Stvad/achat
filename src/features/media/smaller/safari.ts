/** Every browser on an iPhone or iPad is one, too. */
export const isSafari = (): boolean => /AppleWebKit/.test(navigator.userAgent) && !/Chrom/.test(navigator.userAgent)

const ANSWER_MS = 3000
/** Asked what it can do, Safari may never answer while its video chip is stuck. Then it's worth a try. */
export const soon = (answer: Promise<boolean>): Promise<boolean> => Promise.race([answer, new Promise<boolean>(resolve => setTimeout(() => resolve(true), ANSWER_MS))])
