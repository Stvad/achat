# The engine

achat's Matrix engine is [Sable](https://git.sable.moe/SableClient/sable-next)'s Rust core, compiled to WebAssembly. Our fork is a pinned upstream commit (`upstream.json`) plus `patches/`, applied in name order. Most of its work is done by a library, [matrix-rust-sdk](https://git.sable.moe/SableClient/matrix-rust-sdk), which Sable takes from git. `patches/matrix-rust-sdk/` changes that in the same way. The bundle has two modules: the engine, and `sable_search_worker`, which holds the search index. It isn't in git: `lock.json` names it by a hash of its inputs, and it's stored on a GitHub release of this repo.

```bash
pnpm engine:fetch        # put the locked bundle in src/engine/generated/; silent when it's there
pnpm engine:build        # build it from source and update lock.json
pnpm engine:build --dev  # quick and unoptimised, from .local/engine/source as it is now
pnpm engine:publish      # upload the locked bundle, so CI and other machines can fetch it
pnpm engine:update       # move to Sable's newest commit, with our patches
```

Building needs an Apple silicon Mac, `brew install llvm` and about 6 GB, or 8 with `--dev`. The rest goes into `.local/engine/`. In a worktree, make that a link to the main checkout's, so that all of it is there only once, and run one build at a time. Builds run at low priority with 4 jobs; `CARGO_BUILD_JOBS` changes that. They stop when less than 2 GB of disk is left. Downloads are checked against `upstream.json`.

Cloudflare refuses files over 25 MiB, so the app's build compresses `sable_wasm_bg.wasm` and uploads only that ([decision 34](../docs/decisions/0034-the-engine-compressed.md)). Its own size no longer matters for that.

## Changing the engine

1. Run `pnpm engine:build` once, so that `.local/engine/source` holds upstream plus our patches.
2. Edit it there, and try it with `pnpm engine:build --dev`. That also regenerates `protocol.ts`, the types TypeScript sees.
3. Save the change as the next patch. Take the generated `protocol.ts` with it.

   ```bash
   git -C .local/engine/source add --intent-to-add .
   git -C .local/engine/source diff > engine/patches/0002-what-it-does.patch
   ```

4. `pnpm engine:build`, then `pnpm engine:publish`, and commit the patch and `lock.json`. CI fails until it's published.

To change the last patch instead, write `git diff HEAD~1` over it.

The build refuses to touch the source while it has changes that no patch contains.

The library is next to it, in `.local/engine/matrix-rust-sdk`, and changing it goes the same way: `git -C .local/engine/matrix-rust-sdk diff`, into `engine/patches/matrix-rust-sdk/`. Begin such a patch with why it's there and when it can go, and keep that when you change it. The first two are for [one bug, reported there](https://github.com/matrix-org/matrix-rust-sdk/issues/7661). The ninth, by which a batch of messages between devices is saved in one go, can go once the library's own `decrypt_olm_message` saves nothing by itself. Cargo gets our copy through options (`withOurLibrary` in `scripts/engine-build.mjs`), so Sable's own files stay as they are.

Tests of the library that a patch brings run with its own test suite, which CI doesn't do. It takes about 4 GB and a few minutes the first time:

```bash
cd .local/engine/matrix-rust-sdk
RUSTUP_HOME=$PWD/../rustup CARGO_HOME=$PWD/../cargo RUSTUP_TOOLCHAIN=<rust in upstream.json> CARGO_TARGET_DIR=<somewhere to delete> \
  ../cargo/bin/cargo test --locked -p matrix-sdk --features testing --test integration event_cache
```

## Moving to a newer upstream

We take everything that Sable has, every day, instead of picking out fixes: we have changed little, and it stays little only if we don't fall behind. `.github/workflows/engine-update.yml` does it on one of GitHub's Macs, and offers it as one pull request, a draft on the branch `engine-update`. That took 18 minutes and 5 GB on 27 December 2026. It has no schedule of its own: a scheduled task of Claude in the cloud starts it once a day, and anyone who may can start it by hand, on `main`. Without anything new there is none, and it never merges.

- **Whether the owner has to agree** is the first thing in the pull request, with the reasons. When they don't, every check has to have passed, and a Claude session has to have read what changed. The rule, and what it risks, is [decision 23](../docs/decisions/0023-the-engine-every-day.md), which holds once the owner has approved it. Engine changes of our own always wait for them.
- **Read and test it in a cloud session, not on the owner's Mac**, and compare with the `git diff` that the pull request gives, not with the page on Sable's server. From the Mac it's merged with `pnpm merge <number> --yes <commit>`, which runs nothing of it. `pnpm deploy` would.
- **To have it checked and merged**, mark it as ready. That has to be done by a person or a session: what a workflow does with its own token doesn't start the checks that a merge needs. Until then it's made anew whenever Sable has something new. After that it's left as it is.
- **To repair it**, push a commit to `engine-update` that changes only `engine/`, and start the workflow by hand. It builds what's there, so this needs no Mac, and it never throws away a commit that isn't its own. The log of its first job says which patch no longer fits, and where. What it leaves out is in [#634](https://github.com/Stvad/achat/issues/634).
- **If it left out `9999-generated-types.patch`**, nothing was built. It brings that one along itself if new or removed names of fields are all that's in the way, and it adds nothing that runs (`scripts/engine-types.mjs`). Push the patch as it has to be now. Or push any commit there and start the workflow: that build fails, but writes the patch, as below.

**A security fix doesn't always come that way.** The same workflow compares the published advisories of matrix-rust-sdk with our version. If one is for ours, and Sable's newest version hasn't got the fix either, it opens an issue with the label "security update". The issue is public, so it says only what they have published, and how it compares with ours goes to the owner directly. That's the only case for a patch of our own before Sable has it. Begin it with the id of the advisory. The owner agrees before it goes live.

By hand it's `pnpm engine:update`, then `pnpm engine:build`. The first puts Sable's newest commit in `upstream.json`, with the commit of matrix-rust-sdk that its `Cargo.toml` names, and the versions of Rust and the tools that it uses, with the checksums that it has for them. Patches that no longer fit as they are get merged with what changed around them, and the one of the generated types gets the fields that Sable's events have now. If the build then says that `protocol.ts` doesn't match, `pnpm engine:update --types` has it written anew, into a last patch of its own. The workflow does that too, but only keeps that patch with its run, as `types`: the build made it, and our tests run that file, so read it before you push it to `engine-update`. If a patch has a conflict:

```bash
cd .local/engine/source
git checkout --detach <new commit>
git apply --3way <checkout>/engine/patches/0001-….patch   # fix the conflicts
git diff HEAD > <checkout>/engine/patches/0001-….patch
```

For the library it's the same, in `.local/engine/matrix-rust-sdk`. Read there first whether the patch is still needed.

Commit in the source before going on to the next patch. Never resolve `protocol.ts` by hand: `pnpm engine:build --dev` writes it.

Upstream's stores can change between commits. Try the new engine on a test account that the old one signed in, before anyone's phone gets it.

An older engine can also meet what a newer one has stored. Without a connection, or with a slow one, achat opens the version it has kept, and that can be the one before. The same can happen with a good connection, if a newer engine ran but couldn't be kept, and yet another is on its way. `settle` in `public/sw.js` deletes its page when the version that runs has another engine, but only once that engine runs, so achat can be closed in between. So far that's harmless, because all our engines are built from the same upstream commit and store everything in the same way. It isn't any more once `upstream.json` moves. Before that goes live, either see the old engine open what the new one has written, in both browsers and without losing keys, or have the older page deleted before the new engine opens the stores.

`pnpm test:stored-login <old bundle> <new bundle>` tries that, in about a minute: one login goes through the old engine, the new one, the old one and the new one again, in Chromium and WebKit. It checks that it's still signed in, that all messages are there once, that no stored key is lost and one which came while one engine ran is there for the other, that new keys still reach the backup, and that what waits to be sent goes out once. Locally, bundles are in `.local/engine/bundles`. The daily update does it too, and unless it passed there, the owner has to agree. Files on their way are in it, one of them on the server already and its message not. What it doesn't see: a phone, threads, and a login that was stored long ago.

## How a new engine reaches a device

It's 7 MB. So a device that has a whole version goes on opening that one while the new engine loads, and offers the new version when all of it is here (`mayRunOn` in `public/sw.js`). A file that has arrived is kept, so the next visit goes on from there. The engine itself is one file, and one that broke off begins anew. Updates without a new engine are there at the next start, as always.

`older` in `lock.json` has the engines before, each with the day until which it may still open. `pnpm engine:publish` gives the one that's live ten days, and the others keep theirs. So nobody stays behind for good, also when new engines come one after the other.

**For something urgent**, set all days in `older` to one that has passed, and leave them like that. From then on, when there's a connection, none of these engines opens any more, and people wait for the download. Only the page from the server counts for this: an extension could forge what's on the device.

On a device that's full, achat says so and tries again after a day. With room for one engine only, the new one takes the place of the one before as soon as that may not open any more and the new one runs.

## Going back to the version before

- **How:** revert the whole merge on `main` and let that go live as usual. Never put back `lock.json` alone, because the rest of achat may call what only the newer engine has. The older bundle is still on its GitHub release. A device that has the newer engine gets the older one at its next start, because the older one doesn't know it.
- **What it does to a device:** at its next start with a connection it gets the older version. It stays signed in, and keeps its messages and keys, also those that came while the newer one ran. That holds for engines from the same upstream commit. Tried on 26 December 2026 with `0cfba5a071b32aa0`, `8a61fb866e8892a1`, back and forth again, in Chromium and WebKit, not on a phone.
- **What waits to be sent goes out.** Since 27 December 2026 the engine holds back messages to somebody whose identity has changed since they were verified ([decision 21](../docs/decisions/0021-verifying-people.md)). An older one knows nothing of that and sends them.
- **What comes back:** the faults that the newer one repaired. What it has already repaired in the stored messages stays.

## License

Sable is copyright its contributors and licensed under the GNU Affero General Public License, version 3 or later. The text is in the bundle, as `LICENSE`. Upstream names no single copyright holder.

achat contains Sable's code, so the app as a whole is under the same terms:

- Everyone we give it to, which includes everyone who opens the web app, may have the source of the version they got: this repo at that commit, with `engine/`. Because we changed the engine, the app itself has to offer that (section 13): under About in Settings (`src/app/Settings.tsx`).
- They may share it and change it. Nothing is owed to people who never got the app. The repository is public by choice.
- Upstream's part is at the commits in `upstream.json`. If their server goes away, we still owe it: `.local/engine/source` and `.local/engine/matrix-rust-sdk` have copies.
