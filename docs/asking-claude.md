# Asking Claude for changes

> **Status:** step 1 of [decision 7](decisions/0007-changing-achat-by-asking.md). Built and tested against a local Synapse, with stand-ins for GitHub and Anthropic. Not yet set up with real accounts.

In one group chat, the owner writes `@Claude …`. Claude answers in a thread with a link to a cloud session, says when there's a pull request, and then what it changes. A ✅ from an admin on that last message merges it, and puts it live if the deploy job is set up too ([below](#putting-changes-live)). Without that, someone deploys by hand.

## Setting it up

About half an hour, at a computer, after this is merged and deployed. Nothing works until all of it is there, and nothing breaks either.

**1. The room and Claude's account**

- Register a second account on matrix.org, for Claude, with a password. Not by signing in with Google or the like: the Worker needs a password login once.
- Make a room, turn encryption **off** when creating it (it can't be turned off later), and keep it invite-only. Invite Claude. Copy the room id: in Element, Room settings → Advanced.

**2. The database**

```bash
pnpm exec wrangler d1 migrations apply achat --remote
```

**3. The scheduled task**, at [claude.ai/code/routines](https://claude.ai/code/routines) → New task → Cloud

| Field | What to put |
|---|---|
| Prompt | All of `worker/claude/task-prompt.md` |
| Trigger | API. Copy the Fire URL and the token, which is shown once |
| Repository | Only achat |
| Cloud environment | A new one. Network access: Limited, with package managers allowed, plus `cdn.playwright.dev` and `playwright.download.prss.microsoft.com`. Setup script: `scripts/cloud-setup.sh`. No variables and no secrets |
| Connectors | Remove all of them. They are on by default, and would let a chat request reach your mail and calendar |

It can: read achat, push to it and open pull requests **as you**. Its token can only start this one task.

**4. A GitHub token**, at GitHub → Settings → Developer settings → Fine-grained tokens

- Repository access: only achat.
- Permissions: Contents *read and write* (that's what merging needs), Pull requests *read*, Actions *read*.
- It lasts a year at most. When it runs out, Claude says it can't read GitHub. Put the date in your calendar.

**5. Connect them**

```bash
pnpm claude:setup
```

It asks for all of the above, puts Claude in the room, and writes `.claude-secrets.json`. Give that to Cloudflare:

```bash
pnpm exec wrangler secret bulk .claude-secrets.json
```

**6. The webhook**, at GitHub → achat → Settings → Webhooks → Add webhook

- Payload URL: achat's address followed by `/claude/github`. Content type: `application/json`.
- Secret: `GITHUB_WEBHOOK_SECRET` from `.claude-secrets.json`. Then delete that file.
- Events: *Pull requests* and *Workflow runs*, nothing else.

**7. Try it.** Write `@Claude` and something small. The first run also shows whether the cloud environment can do all that the prompt asks, which couldn't be tested here: downloading the engine, the browsers, and `pnpm check`.

### Putting changes live

Optional, and best after a few requests have gone well. Until then, deploy by hand. Why it's built this way: [decision 8](decisions/0008-deploying-an-approved-change.md).

**1. Deploy once by hand** with this version, so that the job can tell what's live:

```bash
pnpm deploy
```

**2. The repository.** Make a private one on GitHub named `achat-deploy`, with a `main` branch. Put in it everything from `deploy/`, the hidden `.github` folder included, and `wrangler.jsonc` from achat. Never add it to a scheduled task or a cloud session: whoever can write there can deploy.

**3. Three tokens**

| Token | Where | What it may do |
|---|---|---|
| Cloudflare | Cloudflare → Account API tokens → Create → *Edit Cloudflare Workers*, only your account | Deploy |
| Reading achat | GitHub → Fine-grained tokens. Only achat. Contents *read* | Read the code |
| Starting the job | GitHub → Fine-grained tokens. Only achat-deploy. Actions *read and write* | Start or stop the job. Not change it, nor read its secrets |

**4. Hand them over.** This asks for the first two and for your Cloudflare account id, which `pnpm exec wrangler whoami` shows. It signs Claude in a second time, for the job:

```bash
pnpm deploy:setup
```

It prints two commands that pass everything to `achat-deploy`. The third token goes to the Worker:

```bash
pnpm exec wrangler secret put DEPLOY_TOKEN
```

The job stops and says so in the chat if a change touches the database, `wrangler.jsonc` or `deploy/`. Then deploy by hand, and copy what changed in the last two to `achat-deploy`.

If putting something live fails, take your ✅ away and put it on again. Not GitHub's "Re-run": that could bring back an older version, so the job refuses it. For something you merged on GitHub, a ✅ on Claude's result puts it live too.

To stop all this, delete the Cloudflare token at Cloudflare.

### Changing it later

To turn everything off, pause the scheduled task, or delete the Worker's secret `CLAUDE_TASK_TOKEN`. To change who may ask or approve, set the secret `CLAUDE_SETTINGS` again.

## How it works

The code is in `worker/claude/`, and `index.ts` there is the way in.

1. **Hearing.** Claude's Matrix account is in one unencrypted room. Two push rules of its own make its homeserver call our Worker for a message with `@Claude` in it, and for reactions, which are never pushed otherwise. Nothing has to run all the time.
2. **Checking.** The call only says where to look. The Worker gets the message itself from the homeserver. Then it checks who wrote it and when, the daily limit, and that it hasn't been dealt with.
3. **Working.** It starts the scheduled task, whose saved prompt is `worker/claude/task-prompt.md`. How work is started is behind `Builder` (`builder.ts`).
4. **Reporting.** The session puts the request's id in its branch name. GitHub calls the Worker about pull requests and checks, and the Worker looks up what's true. Its own findings come first in the message; lines that begin with │ are quoted from the pull request.
5. **Merging.** A result carries the commit it describes, and what that was compared with. A ✅ merges only that, and only if its checks still pass.
6. **Putting it live.** The Worker asks the job in `achat-deploy`, which looks at the approvals and the changes itself (`deploy/deploy.mjs`).

| If | Then |
|---|---|
| A push comes twice | One session, one answer |
| Our Worker is away | The homeserver tries again for 24 hours, in order (tried for some seconds, the 24 hours are from Synapse's source) |
| Something we need fails | It's tried again for five minutes. Then Claude says it couldn't, so that later messages don't wait |
| Anthropic gives no clear answer | It's not tried again, because that could start two sessions. Claude says it doesn't know |
| GitHub's call never comes | An hourly check looks |
| Nothing comes of it for 3 hours | Claude says so, with the link: the session may have a question |
| Something is pushed after the result | The ✅ is refused, and a new result comes |
| The pull request was pointed at another branch before | Its earlier checks don't count. It needs a new push |
| Something else was merged, by hand for example | The deploy job lists it in the chat and waits for a ✅ on that |
| It changes how the checks run (`.github/`, `package.json`, the lockfile, `scripts/*.mjs`, the tools' settings), or 300 files or more | A ✅ can't merge it. It has to be looked at on GitHub |

Not there yet: pictures in a request (Claude says so), steering a running session from the chat, undoing by asking, requests by friends.

## Who can do what

| | Can | Can't |
|---|---|---|
| A person not on the list | Get a polite no | Start or approve anything |
| The cloud session | Push to **any** branch of achat and merge, as the owner. GitHub offers no branch rules for a private repository on the free plan, and Anthropic's proxy doesn't limit branches. Only the prompt forbids it | Deploy, read the chat, reach other repositories |
| The Worker | Speak as Claude in its rooms, start sessions, merge, ask for a deploy | Deploy anything without a ✅. If somebody took it over, it could show you something else than what your ✅ covers |
| The deploy job | Deploy, speak as Claude, read achat | Change achat |
| matrix.org | Forge a request or a ✅, since the room isn't encrypted. With the deploy job set up, that can put something live | Read or change achat's code |
| Anyone with the Worker's address | Have it look at a message again, if they know its id and it's less than a day old | Make up a message, or change one |

Passing checks show that a change works as its tests say. They don't show that it's harmless: they run what the change contains, so one that sets out to can fake them. What protects you is reading the result, and for "Look closely" the code.

And "it's merged" doesn't prove that somebody approved it. That's why the deploy job checks for itself ([decision 8](decisions/0008-deploying-an-approved-change.md)).

The Worker's database keeps the text of each request and the Matrix id of who asked.
