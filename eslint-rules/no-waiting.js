/**
 * `no-waiting`: a test that lets real time pass and hopes that it's enough. On a busy machine it isn't, and the test fails
 * at random; where nothing is to happen, it passes too early instead and notices nothing.
 *
 * Reported is a promise of `setTimeout` with a time, or of `node:timers/promises`, and Playwright's `waitForTimeout`. Not reported:
 * - No time, or 0: that lets everything run that's ready by now, and takes no time.
 * - A pause in a `while` that looks for something: that waits for an outcome.
 * - One of several in a `Promise.race`: that's a limit.
 * - Where Vitest's timers, or the test's own, take the place of the real ones for certain: in the same test, in a
 *   `beforeEach` around it, or in a function of the file. A pause in a function that tests share isn't let through because one of them has such timers.
 */
const FUNCTIONS = new Set(['ArrowFunctionExpression', 'FunctionExpression', 'FunctionDeclaration'])
const TESTS = new Set(['it', 'test', 'fuzz'])
const GLOBAL = new Set(['window', 'globalThis'])
const BEFORE = new Set(['beforeEach', 'beforeAll'])

const above = (node, is) => {
  for (let at = node.parent; at; at = at.parent) if (is(at)) return at
  return null
}
const functionAround = node => above(node, ({type}) => FUNCTIONS.has(type))
/** `it` of `it('…', act)`, of `it.each(…)('…', act)` and of `it.skipIf(…)('…', act)`. */
const nameOf = callee => (callee.type === 'Identifier' ? callee.name : callee.type === 'MemberExpression' ? nameOf(callee.object) : callee.type === 'CallExpression' ? nameOf(callee.callee) : null)
const isGivenTo = (names, node) => node.parent.type === 'CallExpression' && node.parent.arguments.includes(node) && names.has(nameOf(node.parent.callee))
const testAround = node => above(node, at => FUNCTIONS.has(at.type) && isGivenTo(TESTS, at))

/** Whether this call puts other timers in the place of the real `setTimeout`. */
const isFake = ({callee, arguments: [first]}) => {
  if (callee.type !== 'MemberExpression' || callee.object.name !== 'vi') return false
  if (callee.property.name === 'stubGlobal') return first?.value === 'setTimeout'
  if (callee.property.name !== 'useFakeTimers') return false
  const which = first?.type === 'ObjectExpression' && first.properties.find(({key}) => key?.name === 'toFake')?.value
  return which?.type !== 'ArrayExpression' || which.elements.some(each => each?.value === 'setTimeout')
}
/** Where such a call counts: in its test, in the `describe` or file that its `beforeEach` is for, or in all of the file if it's in a function that tests share. */
const reachOf = (fake, file) => {
  const test = testAround(fake)
  if (test) return test
  const around = functionAround(fake)
  return around && isGivenTo(BEFORE, around) ? functionAround(around) ?? file : file
}
const isWithin = (node, reach) => above(node, at => at === reach) !== null

/** Of `new Promise(resolve => setTimeout(resolve, 20))`, which is only a way to write a pause. */
const isPromises = node => node.parent.type === 'NewExpression' && node.parent.callee.name === 'Promise'
const looksForSomething = wait => {
  const around = above(wait, at => at.type === 'WhileStatement' || at.type === 'DoWhileStatement' || (FUNCTIONS.has(at.type) && !isPromises(at)))
  return !!around && !FUNCTIONS.has(around.type) && around.test.type !== 'Literal'
}

const isLimit = wait => above(wait, ({type, callee}) => type === 'CallExpression' && callee.type === 'MemberExpression' && callee.object.name === 'Promise' && callee.property.name === 'race') !== null
const isInPromise = node => above(node, at => FUNCTIONS.has(at.type) && isPromises(at)) !== null

const noWaiting = {
  meta: {
    type: 'problem',
    docs: {description: 'Disallow tests that wait for time to pass.'},
    messages: {
      waits:
        'This lets real time pass and hopes that it’s enough. Wait for the outcome (`vi.waitFor`, `expect.poll`, a locator), or let the time pass with `vi.useFakeTimers`. If only real time will do, say why: `// eslint-disable-line tests/no-waiting -- why`.',
    },
    schema: [],
  },
  create(context) {
    const [fakes, waits] = [[], []]
    /** What the name stands for if it isn't the global: the import or the variable. */
    const ownMeaning = identifier => {
      for (let scope = context.sourceCode.getScope(identifier); scope; scope = scope.upper) {
        const found = scope.set.get(identifier.name)
        if (found) return found.defs[0]
      }
    }
    const isPause = call => {
      const {callee, arguments: args} = call
      const takesTime = at => !!args[at] && args[at].value !== 0
      if (callee.type === 'MemberExpression') {
        if (callee.property.name === 'waitForTimeout') return true
        return callee.property.name === 'setTimeout' && GLOBAL.has(callee.object.name) && takesTime(1) && isInPromise(call)
      }
      if (callee.type !== 'Identifier') return false
      const meaning = ownMeaning(callee)
      if (meaning) return meaning.node.imported?.name === 'setTimeout' && /^(node:)?timers\/promises$/.test(meaning.parent.source.value) && takesTime(0)
      return callee.name === 'setTimeout' && takesTime(1) && isInPromise(call)
    }
    return {
      CallExpression(node) {
        if (isFake(node)) fakes.push(node)
        else if (isPause(node) && !looksForSomething(node) && !isLimit(node)) waits.push(node)
      },
      'Program:exit'(file) {
        const reaches = fakes.map(fake => reachOf(fake, file))
        for (const node of waits) if (!reaches.some(reach => isWithin(node, reach))) context.report({node, messageId: 'waits'})
      },
    }
  },
}

export default {rules: {'no-waiting': noWaiting}}
