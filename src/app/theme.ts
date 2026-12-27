import {useMemo} from 'react'
import {useFacet} from './context'
import {themesFacet, type Theme} from './extensionPoints'

export type ThemeStyle = Readonly<Record<`--${string}`, string>>

/** For the `style` of what it's about. Everything inside is drawn with these. */
export const styleOf = (themes: readonly Theme[]): ThemeStyle => Object.fromEntries(themes.flatMap(({colours}) =>
  Object.entries(colours).map(([name, colour]) => [`--${name}`, typeof colour === 'string' ? colour : `light-dark(${colour.light}, ${colour.dark})`])))

/** Warnings then get colours of their own (`[data-themed]` in src/styles.css). */
export const hasColours = (theme: ThemeStyle) => Object.keys(theme).length > 0

/** Inside a room, with those of the room. */
export const useTheme = (): ThemeStyle => {
  const themes = useFacet(themesFacet)
  return useMemo(() => styleOf(themes), [themes])
}
