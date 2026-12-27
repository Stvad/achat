/** For what a stranger wrote where it could push everything else off the screen, the address to check included. */
export const shorten = (text: string, most = 60): string => {
  const letters = [...text]
  return letters.length > most ? `${letters.slice(0, most).join('')}…` : text
}
