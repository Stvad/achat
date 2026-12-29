/** Every browser on an iPhone or iPad is one, too. */
export const isSafari = (): boolean => /AppleWebKit/.test(navigator.userAgent) && !/Chrom/.test(navigator.userAgent)
