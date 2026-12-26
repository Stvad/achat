import {Boundary} from './Boundary'
import {useFacet} from './context'
import {screensFacet} from './extensionPoints'

export const ScreenView = ({screen, argument}: {screen: string; argument: string | null}) => {
  const found = useFacet(screensFacet).find(({id}) => id === screen)
  return (
    <section className="panel screen" aria-label={found?.title}>
      <header className="bar">
        <a href="#/" className="icon-button back" aria-label="Back to rooms">‹</a>
        <h2>{found?.title ?? 'Nothing here'}</h2>
      </header>
      <Boundary key={argument} fallback={<p className="error pad">This didn’t work. Go back and try again.</p>}>
        {found && <found.Component argument={argument} />}
      </Boundary>
    </section>
  )
}
