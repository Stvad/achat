// The only way these scripts write to the log. GitHub's runner obeys commands in there, such as
// `##[set-output name=sha]…`, wherever they are in a line. So text that others chose, like the name of
// a commit, could give this job its orders. The workflow also turns such commands off.
export const log = text => console.log(String(text).replace(/\s+/g, ' ').replaceAll('##[', '##(').replaceAll('::', ':'))

/** Runs a script's main function. Without this, Node prints everything an error carries. */
export const main = run => run().catch(error => {
  log(`Failed: ${error?.message}`)
  process.exitCode = 1
})
