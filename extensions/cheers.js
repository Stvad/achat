/**
 * @name Cheers
 * @description Adds a button under the title bar that counts how often everybody here has pressed it.
 */
export default ({roomBannersFacet, React: {createElement: h, useState}, useChatData}) => [
  roomBannersFacet.of({
    id: 'cheers/button',
    Component: ({roomId}) => {
      const chat = useChatData(chat => chat, [])
      // Each person has a number of their own, so nothing is lost when two people press at once. Null until it's known.
      const counts = useChatData(chat => chat.values.of(roomId, 'cheers/count'), [roomId])
      const numberOf = value => (Number.isSafeInteger(value) && value > 0 ? value : 0) // somebody else may have written anything
      const all = counts?.reduce((sum, {value}) => sum + numberOf(value), 0)
      const [hasFailed, setFailed] = useState(false)
      const press = async () => {
        // Asked now, because a second press can come before this is drawn again.
        const now = chat.values.of(roomId, 'cheers/count')
        if (!now) return
        const mine = now.find(({personId}) => personId === chat.people.me)
        try {
          await chat.values.put(roomId, 'cheers/count', numberOf(mine?.value) + 1)
          setFailed(false)
        } catch {
          setFailed(true) // the count is back to what it was
        }
      }
      return h('div', {style: {display: 'grid', justifyItems: 'center', padding: '.5rem', pointerEvents: 'none'}},
        h('button', {
          type: 'button', disabled: !counts, onClick: press,
          style: {pointerEvents: 'auto', minHeight: 44, padding: '0 1.1rem', border: '1px solid var(--line)', borderRadius: 99, background: 'var(--panel)', color: 'var(--accent)', fontWeight: 600},
        }, `${hasFailed ? 'Not sent. ' : ''}🎉 Cheers · ${counts ? all : '…'}`))
    },
  }),
]
// End
