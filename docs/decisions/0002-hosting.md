# 2. Host on Cloudflare Workers, on an origin of its own

2026-12-25. Accepted.

## Choice

Static files on Cloudflare Workers at a `workers.dev` address. What isn't there is a 404 that nobody keeps (`worker/index.ts`), never achat's page: browsers kept that as the file ([377](https://github.com/Stvad/achat/issues/377)).

## Why not GitHub Pages

- **Shared storage.** All of a user's Pages projects share `<user>.github.io`. Every other project there, and each of its pull request previews, could read achat's keys. Only a custom domain avoids that.
- **No response headers.** Pages can't send a Content-Security-Policy header.
- **No server code.** Notifications need a push gateway, which can be a Worker in the same project.

## Consequences

- The address is part of people's installs. Moving to a custom domain later means signing in again, so do it before inviting friends.
- Pull request previews can each get their own origin, so a preview can't touch real keys. Until that's set up, `preview_urls` is off.
