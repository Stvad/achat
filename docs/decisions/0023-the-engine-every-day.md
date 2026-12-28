# 23. The engine follows Sable every day

2026-12-27. **Approved by the owner on 2026-12-28**, with the test of a stored login in place.

Our engine is Sable's, with a few patches ([engine/README.md](../../engine/README.md)). It was pinned to one commit, and moving on was work that nobody had planned.

## What happens

- **Once a day a workflow moves the engine to Sable's newest commit**, builds it, has it checked and offers it as one pull request. It never merges.
- **A scheduled task of Claude in the cloud starts it**, daily at 5:00 Pacific, and looks after it: it waits for the run, repairs what broke or says what's needed, reads what changed, and leaves one comment with the exact commit. Either that's fine, or it says why the owner has to be asked. It merges nothing, and it runs nothing that was built. GitHub's machines do that, without anybody's identity.
- **Then it marks the pull request as ready**, once the workflow has ended, unless it advises against the update. That starts the checks that a merge needs. Two things nobody else does:
  - If it has a reason of its own to ask the owner, that also goes to the very top of the description, before it marks it. The chat quotes what stands there, and no comments.
  - If those checks fail, or the pull request no longer fits with `main`, it makes it a draft again, also on a later day. Otherwise the workflow leaves it as it is, no newer engine is offered, and nobody hears of it.
- **Claude posts it in the group chat** once those checks have passed. The message begins with whether the owner has to agree, and why, as the description says it ([how](../asking-claude.md#pull-requests-that-started-elsewhere)). The owner decided that on 2026-12-28. Merging it from there takes their fingerprint, whatever it says. Nothing else that GitHub's own account opens is posted.
- **It may go live without asking the owner** once every check has passed and a Claude session has read what changed. The pull request says first whether that's so.
- **The owner is asked** if:
  - one of our patches no longer fits, or fits only after a merge by Git and is about keys, encryption or who a message goes to
  - somebody had to change something by hand. What the workflow does itself with our patch of the generated types, below, isn't that
  - how messages or keys are stored on a device may have changed
  - the test that opens what the old engine has stored with the new one, the old one and the new one again failed, or didn't run to its end
  - a package or a crate of Sable's own is new in the engine, or comes from another place or another commit, or has another content under the same version
  - something changed that runs while the engine is built (`build.rs`, `.cargo`) or decides how files are put in place, or Sable took commits back
  - Rust files changed that aren't compared and that the engine could be made of, or code that's compared may take in files from elsewhere since then. Crates that the engine does without don't count, such as Sable's desktop app: it changed on most days, and those would all have been a reason to ask. Whoever writes there on purpose can still find a way past this, so it's no substitute for reading
  - the one who reads it finds something odd, or isn't sure
- **It brings one patch along by itself**: `9999-generated-types.patch`, our additions to the types that Sable generates. Each event there lists the fields of all others, so a new field anywhere in Sable's events makes that patch no longer fit, and that alone was a reason to ask on 28 December 2026. Now the workflow puts the new names in those lists and takes out those that are gone. The lines around our additions have to be as they were otherwise, and the additions must be types only, so that what runs is the same. If not, the patch is left out, nothing is built, and the owner is asked. All checks stay as they are, and so does the reading. The owner agreed to that on 2026-12-28, for this one file.
- **It stops at names and manifests that aren't written plainly**, instead of trying to understand them, and says so in an issue. Then somebody has to look.
- **If Sable goes back to what's live**, an update that's still a draft is closed, with a comment. With somebody's commits in it, it stays open, and a comment says that nothing newer is offered until it's closed and its branch deleted.
- **It's read and tested in a cloud session, never on the owner's Mac.** Such a session has no key to `main` and none of the owner's logins, and is thrown away afterwards. On the Mac such an update is only merged, by its exact commit and without running it before: `pnpm merge <number> --yes <commit>`. Not with `pnpm deploy`, which runs all checks right there.
- **Changes to the engine of our own** wait for the owner, as before. So does everything that changes this rule, the workflow or its scripts.

## Why

- **We've changed little.** All twelve patches fitted 54 newer commits without a conflict. Every week that we wait makes the next move larger, and harder to read.
- **Fixes for security come with it.** To pick them out, somebody would have to find them first. The library's fixes of 17 December 2026 were six at once.
- **Asking every day would wear the question out.** Who approves something each morning stops reading it.

## What it risks

The engine reads every message and has the keys. Sable's repository is run by people whom we don't know, and it uses hundreds of packages by others.

- **Harmful code there could reach our devices within a day.** What stands against it: a session reads the changes in the parts that we use, and is told which packages are new or changed. Hidden code in a package, a new one or a new version, may well not be noticed: nobody reads all of them. Waiting longer would give others time to notice first. We give that up for getting fixes early.
- **A version that stores things differently can't be taken back.** Hence the reasons to ask. They go by files and numbers, so a change of a stored type somewhere else isn't noticed. The test with a stored login is what would find it.
- **Building runs others' code, and trying a stored login runs what was built.** So these two jobs have no secret, no right to write and no cache, and the jobs that do have rights run nothing that they made. The second has no rights at all, and runs the engine only in browsers without anybody's login. What both can reach is the internet. What the first one builds can still be anything: nobody can compare the bundle with the source except by building it again. Two builds of one commit on two machines gave the same file, so that's possible.
- **Some of the bundle also runs outside of the browser.** Our tests use its `protocol.ts` in Node, with the rights of whoever runs them, and after the merge every checkout fetches that engine, the Mac's too. So a bundle is taken only if it has exactly the eight files that it should, when it's offered and each time it's fetched. And it's offered only if its `protocol.ts` is, byte for byte, the one in Sable's source with our patches, where it can be read. The rest runs only in a browser. If Sable's own `protocol.ts` had harmful code in it, only the one who reads it would notice.

## What else was possible

| | Why not |
|---|---|
| Only a report of how far behind we are | It would say the same every day, and the work would still be there |
| Take over only fixes, as patches of our own | More patches, so each later move gets harder. Kept for one case: a published security hole that Sable hasn't fixed yet |
| Once a week | Fewer to read, but each is larger. Only the task's schedule would change, if daily turns out to be too much |
| GitHub's own schedule | It comes late or not at all, and nobody would look at a run that failed |
| Follow only Sable's releases | They're made for its own apps, and the library's fixes come in between |
| Keep our event's lines apart from those of others, so that the types patch goes on fitting | Our event has to list the others' fields too, wherever it stands. The patch would fit, and be wrong |
| Merge by itself when the checks pass | No check looks for harmful code |
