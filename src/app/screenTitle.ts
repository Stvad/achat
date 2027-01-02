import {createContext, useContext, useEffect} from 'react'

export const SetScreenTitle = createContext<(title: string | null) => void>(() => {})
/** Another title than the screen's own, for as long as what asks for it is on the screen. */
export const useScreenTitle = (title: string | null) => {
  const set = useContext(SetScreenTitle)
  useEffect(() => {
    set(title)
    return () => set(null)
  }, [set, title])
}
