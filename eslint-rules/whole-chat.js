// A cast hides what a stand-in for the chat lacks. When `ChatApi` gets a new part, its tests fail far from the reason, or only
// once two branches meet (issue 620).
const message = 'This hides what the chat lacks. Give what matters to the test to `standIn` in src/chat/chat.testing.ts, which has the rest and checks what it’s given.'

const wholeChat = {
  meta: {type: 'problem', docs: {description: 'Tests get their chat from `standIn`, not from a cast'}, schema: []},
  create: ({report, sourceCode}) => ({
    TSAsExpression: node => {
      if (!/\bChatApi\b/.test(sourceCode.getText(node.typeAnnotation))) return
      const {expression: given} = node
      const isForced = given.type === 'TSAsExpression' && ['TSUnknownKeyword', 'TSAnyKeyword', 'TSNeverKeyword'].includes(given.typeAnnotation.type)
      if (isForced || given.type === 'ObjectExpression') report({node, message})
    },
  }),
}

export default {rules: {'whole-chat': wholeChat}}
