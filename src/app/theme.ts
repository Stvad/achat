import {useMemo} from 'react'
import {useFacet} from './context'
import {unreadable} from './contrast'
import {themesFacet, type Theme} from './extensionPoints'

export type ThemeStyle = Readonly<Record<`--${string}`, string>>

/** Each can be read by itself, but not always with what another one changed. Then the later one is left out. */
const together = (themes: readonly Theme[]): Theme['colours'] => themes.reduce<Theme['colours']>((before, {id, colours}) => {
  const both = {...before, ...colours}
  const problem = unreadable(both)
  if (problem) console.warn(`The colours of “${id}” don’t go with the others: ${problem}`)
  return problem ? before : both
}, {})
/** For the `style` of what it's about. Everything inside is drawn with these. */
export const styleOf = (themes: readonly Theme[]): ThemeStyle => Object.fromEntries(Object.entries(together(themes)).map(([name, colour]) =>
  [`--${name}`, typeof colour === 'string' ? colour : `light-dark(${colour.light}, ${colour.dark})`]))

/** Warnings then get colours of their own (`[data-themed]` in src/styles.css). */
export const hasColours = (theme: ThemeStyle) => Object.keys(theme).length > 0

/** Inside a room, with those of the room. */
export const useTheme = (): ThemeStyle => {
  const themes = useFacet(themesFacet)
  return useMemo(() => styleOf(themes), [themes])
}
