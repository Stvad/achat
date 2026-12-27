/**
 * @name Example
 * @description Adds “Say thanks” to the menu of a message, counts the questions in the conversation, and takes “Copy text” away.
 */

// docs/architecture.md, “Extensions that a room carries”, says what an extension is called with.
export default ({actionsFacet, roomStatusFacet, messageRenderersFacet, change, React: {createElement: h}, useChatData}) => [
  // Adds something to what's there.
  actionsFacet.of({
    about: 'message', id: 'example/thanks', label: 'Say thanks',
    applies: ({message}) => !message.mine,
    run: ({message: {roomId, senderName}, chat}) => chat.sendText(roomId, {body: `Thanks, ${senderName}!`}),
  }),

  // Shows something, and keeps it up to date.
  roomStatusFacet.of({
    id: 'example/questions',
    Component: ({roomId}) => {
      const questions = useChatData(chat => chat.messages(roomId).filter(({body}) => body.endsWith('?')).length, [roomId])
      return questions > 0 ? h('p', {className: 'quiet pad'}, `Questions so far: ${questions}`) : null
    },
  }),

  // Puts something around what achat shows. The same id is in src/features/text/index.tsx.
  change(messageRenderersFacet, 'text', ({Component, ...text}) => ({
    ...text,
    Component: props => (props.message.body.endsWith('!') ? h('strong', null, h(Component, props)) : h(Component, props)),
  })),

  // Switches something off.
  change(actionsFacet, 'copy', () => null),
]
