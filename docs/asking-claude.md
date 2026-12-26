# Asking Claude for changes

> **Status:** step 1 of [decision 7](decisions/0007-changing-achat-by-asking.md). Built and tested against a local Synapse, with stand-ins for GitHub and Anthropic. Not yet set up with real accounts.

In one group chat, the owner writes `@Claude …`. Claude answers in a thread with a link to a cloud session, says when there's a pull request, and then what it changes. A ✅ from an admin on that last message merges it. It isn't live until someone deploys.

## How it works

The code is in `worker/claude/`, and `index.ts` there is the way in.

1. **Hearing.** Claude's Matrix account is in one unencrypted room. Two push rules of its own make its homeserver call our Worker for a message with `@Claude` in it and for reactions. Nothing has to run all the time.
2. **Checking.** The call only says where to look. The Worker gets the message itself from the homeserver, so a made-up call does nothing. Then it checks the person, the daily limit, and that this message hasn't been dealt with.
3. **Working.** It starts the scheduled task, whose saved prompt is `worker/claude/task-prompt.md`. How work is started is behind `Builder` (`builder.ts`).
4. **Reporting.** The session puts the request's id in its branch name. GitHub calls the Worker about pull requests and checks, and the Worker looks up what's true. The text comes from the pull request. The size, the checks and "Look closely" are the Worker's own findings.
5. **Merging.** A result names one commit. A ✅ merges only that commit, and only if its checks still pass.

What was measured against Synapse 1.167.1 and is relied on:

- Reactions are never pushed without a rule that says so.
- A typed `@Claude` is caught by a rule on the text. `@claudette` isn't; `me@claude.ai` is, so the Worker looks again.
- A push can carry the whole message. We ask for the id only, and look the message up.
- When our Worker is away, Synapse tries again after 1, 2, 4 seconds and so on, in order. By its source, it goes on for 24 hours and then drops what's left.
- Sending with the same transaction id twice gives one message. By its source, for 24 hours.

| If | Then |
|---|---|
| A push comes twice | One session, one answer |
| Anthropic gives no clear answer | It's not tried again, because that could start two. Claude says it doesn't know |
| GitHub's call never comes | An hourly check looks |
| No pull request after 3 hours | Claude says so, with the link: the session may have a question |
| Something is pushed after the result | The ✅ is refused, and a new result comes |
| It changes how the checks run (`.github/`, `package.json`, `scripts/*.mjs`, the tools' settings), or 300 files or more | A ✅ can't merge it. It has to be looked at on GitHub, because such a change can fake its own checks |

Not there yet: pictures in a request (Claude says so), steering a running session from the chat, undoing by asking, requests by friends.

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
- It lasts a year at most. When it runs out, Claude goes quiet about results, so put the date in your calendar.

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

To turn it off, pause the scheduled task, or delete the Worker's secret `CLAUDE_TASK_TOKEN`. To change who may ask or approve, set the secret `CLAUDE_SETTINGS` again.

## Who can do what

| | Can | Can't |
|---|---|---|
| A person not on the list | Get a polite no | Start or approve anything |
| The cloud session | Push to **any** branch of achat and merge, as the owner. GitHub offers no branch rules for a private repository on the free plan, and Anthropic's proxy doesn't limit branches. Only the prompt forbids it | Deploy, read the chat, reach other repositories |
| The Worker | Speak as Claude in its rooms, start sessions, merge | Deploy |
| matrix.org | Forge a request or a ✅, since the room isn't encrypted | Deploy |
| Anyone with the Worker's address | Make it look something up | Make it believe anything |

So "it's merged" doesn't prove that somebody approved it. That's why deploying has to stay separate ([decision 8](decisions/0008-deploying-an-approved-change.md)).

The Worker's database keeps the text of each request and the Matrix id of who asked.
