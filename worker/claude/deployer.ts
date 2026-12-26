// Asks for a deploy. Whether there is one isn't decided here: a job in a repository of its own looks
// at the approvals and the changes itself (deploy/, docs/decisions/0008-deploying-an-approved-change.md).

/** On the job's question whether to put more live than was approved. */
export const QUESTION = 'dev.achat.deploy'

export interface Deployer {
  /** `approval` is the id of the ✅ that led to this, so that the job answers there. Safe to repeat.
   *  False if we may not. */
  start(approval: string): Promise<boolean>
}

export const deployJob = (token: string, api = 'https://api.github.com'): Deployer => ({
  start: async approval => {
    const response = await fetch(`${api}/repos/Stvad/achat-deploy/actions/workflows/deploy.yml/dispatches`, {
      method: 'POST',
      headers: {Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'User-Agent': 'achat', 'X-GitHub-Api-Version': '2022-11-28'},
      body: JSON.stringify({ref: 'main', inputs: {approval}}),
      signal: AbortSignal.timeout(20_000),
    })
    if (response.status >= 500 || response.status === 429) throw new Error(`GitHub answered ${response.status} to a deploy`)
    return response.ok
  },
})
