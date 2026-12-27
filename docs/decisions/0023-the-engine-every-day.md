# 23. The engine follows Sable every day

2026-12-27. **Proposed.** It holds once the owner has approved the pull request that brings this file. Until then, and as long as [AGENTS.md](../../AGENTS.md) says that every new engine waits for the owner, it does.

Our engine is Sable's, with a few patches ([engine/README.md](../../engine/README.md)). It was pinned to one commit, and moving on was work that nobody had planned.

## What happens

- **Every night a workflow moves the engine to Sable's newest commit**, builds it, has it checked and offers it as one pull request. It never merges.
- **It may go live without asking the owner** once every check has passed and a Claude session has read what changed. The pull request says first whether that's so.
- **The owner is asked** if:
  - one of our patches no longer fits, or fits only after a merge by Git and is about keys, encryption or who a message goes to
  - somebody had to change something by hand
  - how messages or keys are stored on a device may have changed
  - the test that opens what the old engine has stored with the new one, the old one and the new one again failed, or doesn't exist yet
  - a dependency comes from another place than before, or Sable took commits back
  - the one who reads it finds something odd, or isn't sure
- **Changes to the engine of our own** wait for the owner, as before. So does everything that changes this rule, the workflow or its scripts.

## Why

- **We've changed little.** All twelve patches fitted 54 newer commits without a conflict. Every week that we wait makes the next move larger, and harder to read.
- **Fixes for security come with it.** To pick them out, somebody would have to find them first. The library's fixes of 17 December 2026 were six at once.
- **Asking every day would wear the question out.** Who approves something each morning stops reading it.

## What it risks

The engine reads every message and has the keys. Sable's repository is run by people whom we don't know, and it uses hundreds of packages by others.

- **Harmful code there could reach our devices within a day.** What stands against it: a session reads the changes in the parts that we use, and is told of packages from a new place. It doesn't read what's in the packages, and well hidden code would get past it. Waiting longer would give others time to notice first. We give that up for getting fixes early.
- **A version that stores things differently can't be taken back.** Hence the reasons to ask. They go by files and numbers, so a change of a stored type somewhere else isn't noticed. The test with a stored login is what would find it.
- **Building runs others' code.** So that job has no secret, no right to write and no cache, and the jobs that do have rights run nothing that it made. What it builds can still be anything: nobody can compare the bundle with the source except by building it again.

## What else was possible

| | Why not |
|---|---|
| Only a report of how far behind we are | It would say the same every day, and the work would still be there |
| Take over only fixes, as patches of our own | More patches, so each later move gets harder. Kept for one case: a published security hole that Sable hasn't fixed yet |
| Once a week | Fewer to read, but each is larger. It's one line in the workflow, if daily turns out to be too much |
| Follow only Sable's releases | They're made for its own apps, and the library's fixes come in between |
| Merge by itself when the checks pass | No check looks for harmful code |
