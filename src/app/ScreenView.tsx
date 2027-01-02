import {useState, type ReactNode} from 'react'
import {Boundary} from './Boundary'
import {useFacet} from './context'
import {screensFacet} from './extensionPoints'
import {roomListHref} from './route'
import {SetScreenTitle} from './screenTitle'
import {useKeyboardFocus} from './shortcuts/focus'

export const ScreenFrame = ({title, children}: {title: string; children: ReactNode}) => (
  <section className="panel screen" aria-label={title} ref={useKeyboardFocus()}>
    <header className="bar">
      <a href={roomListHref} className="icon-button back" aria-label="Back to rooms">‹</a>
      <h2>{title}</h2>
    </header>
    {children}
  </section>
)

export const ScreenView = ({screen, argument}: {screen: string; argument: string | null}) => {
  const found = useFacet(screensFacet).find(({id}) => id === screen)
  const [title, setTitle] = useState<string | null>(null)
  return (
    <ScreenFrame title={title ?? found?.title ?? 'Nothing here'}>
      <Boundary key={argument} fallback={<p className="error pad">This didn’t work. Go back and try again.</p>}>
        {found && <SetScreenTitle value={setTitle}><found.Component argument={argument} /></SetScreenTitle>}
      </Boundary>
    </ScreenFrame>
  )
}
