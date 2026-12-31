import {channels, coloursOn, contrast, OWN, toColour, type Brought, type Pair, type Screen} from './contrast'

// Small signs, such as “Not encrypted”, have no background of their own. So that no theme can hide one, achat picks their colours, for each theme and
// each ground.

/** WCAG asks for 4.5 for small text. The rest is for how a browser rounds a ground that shines through. One of black and white has 4.58 on any. */
const LEAST = 4.55
const STEPS = 100

type Colours = ReturnType<typeof coloursOn>

/** As much of the accent as src/app/quote.css has. */
const quoteOn = (ground: string, accent: string) => {
  const over = channels(accent)
  return channels(ground).map((part, i) => part * 0.9 + over[i] * 0.1)
}
/** What a sign can stand on. Where each is on the screen: src/app/signs.css. */
const GROUNDS = {
  bg: ({bg}) => channels(bg),
  panel: ({panel}) => channels(panel),
  mine: ({mine}) => channels(mine),
  quote: ({panel, accent}) => quoteOn(panel, accent),
  'quote-mine': ({mine, accent}) => quoteOn(mine, accent),
} as const satisfies Record<string, (colours: Colours) => number[]>

/** What each begins as. Warnings and the sign of somebody verified are achat's, whatever a theme brings. The quiet ones may fit in. */
const SIGNS = {
  error: (_, screen) => OWN.error[screen],
  verified: (_, screen) => OWN.accent[screen],
  note: ({quiet}) => quiet,
} as const satisfies Record<string, (colours: Colours, screen: Screen) => string>

type SignColours = Record<`${keyof typeof SIGNS}-on-${keyof typeof GROUNDS}`, Pair>

/** The same colour, lighter or darker, and no more than it takes to be read there. */
const readableOn = (ground: readonly number[], colour: string): string => {
  if (contrast(colour, ground) >= LEAST) return colour
  const parts = channels(colour)
  const own = (Math.max(...parts) + Math.min(...parts)) / 2
  const strengths = parts.map(part => (part - own) / (Math.min(own, 1 - own) || 1))
  /** 0 is black, and 1 white. */
  const at = (light: number) => toColour(strengths.map(strength => light + strength * Math.min(light, 1 - light)))
  const isEnough = (light: number) => contrast(at(light), ground) >= LEAST
  // White, or else black. Hardly ever both would do.
  const end = isEnough(1) ? 1 : 0
  const step = (i: number) => own + (end - own) * i / STEPS
  let [less, enough] = [0, STEPS]
  while (enough - less > 1) {
    const between = (less + enough) >> 1
    if (isEnough(step(between))) enough = between
    else less = between
  }
  return at(step(enough))
}

const namesOf = <Name extends string>(all: Record<Name, unknown>) => Object.keys(all) as Name[]

export const signsOn = (brought: Brought): SignColours => {
  const colours = {light: coloursOn(brought, 'light'), dark: coloursOn(brought, 'dark')}
  const pick = (sign: keyof typeof SIGNS, ground: keyof typeof GROUNDS, screen: Screen) =>
    readableOn(GROUNDS[ground](colours[screen]), SIGNS[sign](colours[screen], screen))
  return Object.fromEntries(namesOf(SIGNS).flatMap(sign => namesOf(GROUNDS).map(ground =>
    [`${sign}-on-${ground}`, {light: pick(sign, ground, 'light'), dark: pick(sign, ground, 'dark')}]))) as SignColours
}
