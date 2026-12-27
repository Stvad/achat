# The engine

achat's Matrix engine is [Sable](https://git.sable.moe/SableClient/sable-next)'s Rust core, compiled to WebAssembly. Our fork is a pinned upstream commit (`upstream.json`) plus `patches/`, applied in name order. Most of its work is done by a library, [matrix-rust-sdk](https://git.sable.moe/SableClient/matrix-rust-sdk), which Sable takes from git. `patches/matrix-rust-sdk/` changes that in the same way. The bundle has two modules: the engine, and `sable_search_worker`, which holds the search index. It isn't in git: `lock.json` names it by a hash of its inputs, and it's stored on a GitHub release of this repo.

```bash
pnpm engine:fetch        # put the locked bundle in src/engine/generated/; silent when it's there
pnpm engine:build        # build it from source and update lock.json
pnpm engine:build --dev  # quick and unoptimised, from .local/engine/source as it is now
pnpm engine:publish      # upload the locked bundle, so CI and other machines can fetch it
```

Building needs an Apple silicon Mac, `brew install llvm` and about 6 GB, or 8 with `--dev`. The rest goes into `.local/engine/`. In a worktree, make that a link to the main checkout's, so that all of it is there only once, and run one build at a time. Builds run at low priority with 4 jobs; `CARGO_BUILD_JOBS` changes that. They stop when less than 2 GB of disk is left. Downloads are checked against `upstream.json`.

Cloudflare refuses files over 25 MiB, and `sable_wasm_bg.wasm` is close to that.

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

The library is next to it, in `.local/engine/matrix-rust-sdk`, and changing it goes the same way: `git -C .local/engine/matrix-rust-sdk diff`, into `engine/patches/matrix-rust-sdk/`. Begin such a patch with why it's there and when it can go, and keep that when you change it. The first two are for [one bug, reported there](https://github.com/matrix-org/matrix-rust-sdk/issues/7661). Cargo gets our copy through options (`withOurLibrary` in `scripts/engine-build.mjs`), so Sable's own files stay as they are.

Tests of the library that a patch brings run with its own test suite, which CI doesn't do. It takes about 4 GB and a few minutes the first time:

```bash
cd .local/engine/matrix-rust-sdk
RUSTUP_HOME=$PWD/../rustup CARGO_HOME=$PWD/../cargo RUSTUP_TOOLCHAIN=<rust in upstream.json> CARGO_TARGET_DIR=<somewhere to delete> \
  ../cargo/bin/cargo test --locked -p matrix-sdk --features testing --test integration event_cache
```

## Moving to a newer upstream

Put the new commit in `upstream.json`, and the Rust and wasm-bindgen versions it uses (`rust-toolchain.toml`, `Cargo.lock`; its `.mise/mise.lock` has checksums to compare). `library` has the commit of matrix-rust-sdk that its `Cargo.toml` names. Then `pnpm engine:build`. If a patch no longer applies:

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

`pnpm test:stored-login <old bundle> <new bundle>` tries that, in about a minute: one login goes through the old engine, the new one, the old one and the new one again, in Chromium and WebKit. It checks that it's still signed in, that all messages are there once, that no stored key is lost and one which came while one engine ran is there for the other, that new keys still reach the backup, and that what waits to be sent goes out once. Locally, bundles are in `.local/engine/bundles`. What it doesn't see: a phone, files, threads, and a login that was stored long ago.

## How a new engine reaches a device

It's 7 to 9 MB. So a device that has a whole version goes on opening that one while the new engine loads, and offers the new version when all of it is here (`mayRunOn` in `public/sw.js`). A file that has arrived is kept, so the next visit goes on from there. The engine itself is one file, and one that broke off begins anew. Updates without a new engine are there at the next start, as always.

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
