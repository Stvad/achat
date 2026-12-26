import {Component, type ComponentType, type ReactNode} from 'react'

/** Shows `fallback` when what's inside breaks, so that the rest keeps working. */
export class Boundary extends Component<{fallback: ReactNode; onBroken?: (error: unknown) => void; children: ReactNode}, {failed: boolean}> {
  state = {failed: false}
  static getDerivedStateFromError = () => ({failed: true})
  componentDidCatch(error: unknown) { this.props.onBroken?.(error) }
  render = () => (this.state.failed ? this.props.fallback : this.props.children)
}

/** What features contributed to one place, each on its own. */
export const Contributions = <Props extends object>({items, props}: {items: readonly {id: string; Component: ComponentType<Props>}[]; props: Props}) =>
  items.map(({id, Component}) => <Boundary key={id} fallback={null}><Component {...props} /></Boundary>)
