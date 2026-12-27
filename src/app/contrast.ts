// Whether what's written can be read, for colours that extensions bring.

export type Pair = Readonly<{light: string; dark: string}>
/** achat's own, as in src/styles.css: what an extension leaves out stays as it is. */
export const OWN = {
  bg: {light: '#f6f4ef', dark: '#17181a'},
  panel: {light: '#fffefa', dark: '#1f2123'},
  ink: {light: '#22241f', dark: '#e9e7e1'},
  quiet: {light: '#6a6c63', dark: '#9b9d96'},
  line: {light: '#e2dfd5', dark: '#303336'},
  accent: {light: '#1f5c4d', dark: '#7cc4ae'},
  'on-accent': {light: '#fffefa', dark: '#12211c'},
  mine: {light: '#dcebe3', dark: '#24403a'},
  error: {light: '#a3341f', dark: '#f0a08e'},
} as const satisfies Record<string, Pair>
type Name = keyof typeof OWN

/** What stands on what. Lines are left out: nothing is said by them alone. */
const ON: readonly (readonly [Name, readonly Name[]])[] = [
  ['ink', ['bg', 'panel', 'mine']], ['quiet', ['bg', 'panel', 'mine']], ['accent', ['bg', 'panel', 'mine']], ['error', ['bg', 'panel', 'mine']], ['on-accent', ['accent']],
]
/** Taste is up to people. This only keeps something from vanishing. */
const LEAST = 3
/** Nobody can change that colour, and one that's dark on every screen should be possible. Warnings have a ground of their own anyway. */
const LEAST_ERROR = 2

/** Between 0 and 1, as WCAG has it. */
const lightness = (colour: string): number => {
  const digits = colour.length === 4 ? [...colour.slice(1)].map(digit => digit + digit).join('') : colour.slice(1)
  const [r, g, b] = [0, 2, 4].map(at => parseInt(digits.slice(at, at + 2), 16) / 255).map(part => (part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4))
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
/** From 1, where nothing can be seen, to 21. */
export const contrast = (one: string, other: string): number => {
  const [dark, light] = [lightness(one), lightness(other)].sort((a, b) => a - b)
  return (light + 0.05) / (dark + 0.05)
}

/** Says which can't be read, for the author. Null if all can. */
export const unreadable = (colours: Readonly<Partial<Record<Name, string | Pair | undefined>>>): string | null => {
  const of = (name: Name, screen: keyof Pair) => {
    const colour = colours[name] ?? OWN[name]
    return typeof colour === 'string' ? colour : colour[screen]
  }
  for (const screen of ['light', 'dark'] as const) for (const [name, places] of ON) for (const place of places) {
    const found = contrast(of(name, screen), of(place, screen))
    const least = name === 'error' ? LEAST_ERROR : LEAST
    if (found < least) return `“${name}” can’t be read on “${place}” on a ${screen} screen: the contrast is ${found.toFixed(1)}, and ${least} is the least`
  }
  return null
}
