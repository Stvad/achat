/** As `shared/markdown.ts` finds them. */
const LINES = /^([ \t]*)(`{3,})[\w+#-]*[ \t]*\n[\s\S]*?\n?^\1?\2[ \t]*$/gm
const WORDS = /`[^`\n]+`/g

/** Whether what's written next can become part of some code: it's still open. */
export const endsInCode = (text: string): boolean => {
  const rest = `${text}:`.replace(LINES, '') // with something on the last line, which then doesn't end any
  // What's before some code on its line can't be the start of more, or it would have ended there.
  return /^[ \t]*`{3,}[\w+#-]*[ \t]*\n/m.test(rest) || /`[^\n]*$/.test(rest.replace(WORDS, '\n'))
}
