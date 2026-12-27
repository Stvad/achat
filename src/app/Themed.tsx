import {useEffect} from 'react'
import {hasColours, useTheme} from './theme'

/** Colours for all of achat. What a room brings counts only inside it. */
export const Themed = () => {
  const theme = useTheme()
  useEffect(() => {
    if (!hasColours(theme)) return
    const {style} = document.documentElement
    document.documentElement.dataset.themed = ''
    const colours = Object.entries(theme)
    colours.forEach(([name, colour]) => style.setProperty(name, colour))
    return () => {
      colours.forEach(([name]) => style.removeProperty(name))
      delete document.documentElement.dataset.themed
    }
  }, [theme])
  return null
}
