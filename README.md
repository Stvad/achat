# achat

A Matrix chat client you can reshape from the inside: ask for a change in the chat, and the app you're using changes.

It's a web app that installs to a phone's home screen. It signs in to an existing Matrix account, and conversations stay end-to-end encrypted.

```bash
pnpm install
pnpm engine:fetch   # the Matrix engine, built from Rust; needs `gh auth login`
pnpm dev      # http://localhost:5273
pnpm check    # everything CI runs: types, lint, unit tests, build, real browsers
pnpm deploy   # runs the check, then publishes to Cloudflare
```

The browser tests start a private Matrix server on localhost, which needs [uv](https://docs.astral.sh/uv/).

- [Vision](docs/vision.md): what this is for
- [Roadmap](docs/roadmap.md): what's done and what's next
- [Architecture](docs/architecture.md): the layers and why they're separate
- [Decisions](docs/decisions/): choices made, with the alternatives
- [The engine](engine/README.md): Sable's Rust core with our patches, how to change it, and its license
- [AGENTS.md](AGENTS.md): how to work in this repo
