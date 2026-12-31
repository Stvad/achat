import {channels, contrast, OWN, toColour, type Pair} from './contrast'

// The small signs, such as “Not encrypted”, have no background of their own. So that no theme can hide one, achat picks their colours itself, for
// each theme and for all that they can stand on.

/** WCAG asks for 4.5 for small text. The rest is for how a browser rounds a ground that shines through. One of black and white has 4.58 on any. */
const LEAST = 4.55
const STEPS = 100

/** On one screen. */
type Colours = Readonly<Record<keyof typeof OWN, string>>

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
} as const satisfies Record<string, (colours: Colours, screen: keyof Pair) => string>

export type SignColours = Record<`${keyof typeof SIGNS}-on-${keyof typeof GROUNDS}`, Pair>

/** The same colour, lighter or darker, and no more than it takes to be read there. */
export const readableOn = (ground: readonly number[], colour: string): string => {
  if (contrast(colour, ground) >= LEAST) return colour
  const parts = channels(colour)
  const own = (Math.max(...parts) + Math.min(...parts)) / 2
  const strengths = parts.map(part => (part - own) / (Math.min(own, 1 - own) || 1))
  /** 0 is black, and 1 white. */
  const at = (light: number) => toColour(strengths.map(strength => light + strength * Math.min(light, 1 - light)))
  const found = [0, 1].flatMap(end => {
    const step = (i: number) => own + (end - own) * i / STEPS
    const isEnough = (i: number) => contrast(at(step(i)), ground) >= LEAST
    if (!isEnough(STEPS)) return []
    let [less, enough] = [0, STEPS]
    while (enough - less > 1) {
      const between = (less + enough) >> 1
      if (isEnough(between)) enough = between
      else less = between
    }
    return step(enough)
  })
  // In the middle there's most of a colour, and none at the ends.
  return at(found.toSorted((a, b) => Math.abs(a - 0.5) - Math.abs(b - 0.5))[0])
}

const namesOf = <Name extends string>(all: Record<Name, unknown>) => Object.keys(all) as Name[]

export const signsOn = (brought: Readonly<Partial<Record<keyof typeof OWN, string | Pair | undefined>>>): SignColours => {
  const [light, dark] = (['light', 'dark'] as const).map(screen => {
    const here = Object.fromEntries(namesOf(OWN).map(name => {
      const colour = brought[name] ?? OWN[name]
      return [name, typeof colour === 'string' ? colour : colour[screen]]
    })) as Colours
    const grounds = namesOf(GROUNDS).map(name => [name, GROUNDS[name](here)] as const)
    return new Map(namesOf(SIGNS).flatMap(sign => grounds.map(([name, ground]) => [`${sign}-on-${name}` as const, readableOn(ground, SIGNS[sign](here, screen))])))
  })
  return Object.fromEntries([...light].map(([name, colour]) => [name, {light: colour, dark: dark.get(name)!}])) as SignColours
}
