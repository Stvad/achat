# 35. Previews of links that you send

2027-01-01. **Built.** The owner wants a card for a link that somebody writes, for any address, made without holding anything up: “if it works, great, we show things, and if it doesn't, that's too bad.” Not tried on real phones, and in Safari only in parts.

## What happens

A link in the text box gets a card above it once its title or picture is known, and a button takes the card away. What's there when somebody presses Send goes along, inside the encrypted message, in the form of [MSC4095](https://github.com/matrix-org/matrix-spec-proposals/blob/main/proposals/4095-bundled-url-previews.md). Nothing waits for it. If nothing comes, nothing is said.

- **Only for links that one writes oneself, and only once they're complete:** pasted, or with a space after them. Never for links in messages that arrive. Whoever sent one could see when it's read, and from which internet address.
- **One switch in Settings,** “Previews of links you send”, on by default and only for this device.
- **One card,** for the first link that isn't in code. Captions and changes to a message get none, and a changed message loses the one it had.
- **Taking it away** is kept for that link in that draft, and the message then says that it wants no preview, so that other apps don't make one.

## Who is asked

achat's own device asks the site itself, not a server of ours or the homeserver, which would learn of links in encrypted chats. The site then learns what it learns when somebody opens the link: that it was asked for, from which internet address. The browser adds where the question comes from (`Origin`), which is achat's address, and that can't be left out. No cookies and no `Referer` go along.

A browser lets one site read another only if that one allows it, and most don't. Of 36 ordinary pages, 3 could be read. So there's a small table of sites with an interface that anybody may ask (`src/features/linkPreviews/sites.ts`): YouTube, Spotify, Vimeo, SoundCloud, Wikipedia, GitHub and Hacker News. X, TikTok and Reddit gave nothing usable. An extension can add one (`linkSitesFacet`): an address pattern, what to ask, and where in the answer the title is. That's only data, and only for the person whose extension it is, because a chat's extension could otherwise have everybody's links sent somewhere.

## A worker with rules of its own

The Content-Security-Policy lets achat's page reach only the Matrix server. It stays as it is. The asking is done in a worker of its own (`linkReader.ts`), because a worker follows the policy that its file is served with: this one may reach any `https:` address, and nothing else is allowed there. Policies from several rules in `public/_headers` add up, so for this one file the usual policy is taken away first. `scripts/headers.test.mjs` has every policy written out, and `pnpm test:push` compares it with what Cloudflare's software really serves.

The worker gets an address, and gives back a title, a description and a small picture that it has drawn anew. It ends after each link, and after 15 seconds at the latest. It reads at most 600 KB of a page and 5 MB of a picture. A picture that would unpack to more than 50 million pixels isn't opened, and only PNG, JPEG and WebP are, because those say how large they are. It reads HTML as text (`readPage.ts`), and nothing of it gets into achat as HTML. Addresses with a name and password, numbers instead of names, and names that are only for a home or a company are refused, also if a site leads there.

**What this costs.** Until now, code that ran in achat's page and meant harm could reach no other server without something that people can notice, such as opening a window. It can start this worker, too, and have it ask for an address with something secret in it. Nobody would see that. Which code runs there is what protects against it: achat's own, and extensions that somebody has turned on after seeing their code. Those could already read everything that achat can. This makes it easier for one to pass it on.

Two more limits:
- **A name on the internet can lead into somebody's own network.** The worker can't tell, because browsers don't say which number a name stands for. Any page that one opens can try the same, and like there, the answer can be read only if the device in the network allows it.
- **A site that leads elsewhere** is followed by the browser. Where it ended is checked only afterwards, so the question has been asked by then.

## Other ways

- **Having the homeserver do it** (`/preview_url`) works for nearly every site. It would tell the server each link of an encrypted chat. Ruled out.
- **Having our Worker on Cloudflare do it** works for as many. Then we would learn all links, and would run something that fetches any address for anybody.
- **Loosening the page's policy** needs no worker, and would let any code in the page send anything anywhere, and read the answers.

## The picture

It's put on the server as soon as the card shows, encrypted if the chat is, so that Send doesn't wait for it. So it's there also if the message is never sent. The engine loads pictures of previews only from an address, and would need one that's readable on the server. Instead it gets one that leads nowhere, and its worker answers that request itself (`src/engine/linkPictures.ts`). So the engine didn't have to change.
