import type {LinkSite} from '@/app/extensionPoints'
import type {Asked} from './reader'

const WORDS = {title: 'title', description: 'author_name', picture: 'thumbnail_url'}
/** Sites whose pages no other page may read, but that answer questions about them. All were tried on 1 January 2027. More can be contributed
 *  (`linkSitesFacet`). */
export const SITES: readonly LinkSite[] = [
  {id: 'youtube', pattern: /^https:\/\/(?:(?:www\.|m\.|music\.)?youtube\.com\/(?:watch\?|shorts\/|live\/|playlist\?)|youtu\.be\/[\w-])/, ask: 'https://www.youtube.com/oembed?format=json&url=$url', ...WORDS},
  {id: 'spotify', pattern: /^https:\/\/open\.spotify\.com\/./, ask: 'https://open.spotify.com/oembed?url=$url', title: 'title', picture: 'thumbnail_url'},
  {id: 'vimeo', pattern: /^https:\/\/(?:www\.|player\.)?vimeo\.com\/./, ask: 'https://vimeo.com/api/oembed.json?url=$url', ...WORDS},
  {id: 'soundcloud', pattern: /^https:\/\/(?:www\.|m\.|on\.)?soundcloud\.com\/./, ask: 'https://soundcloud.com/oembed?format=json&url=$url', ...WORDS},
  {id: 'wikipedia', pattern: /^https:\/\/([a-z-]{2,12})\.(?:m\.)?wikipedia\.org\/wiki\/([^?#]+)/, ask: 'https://$1.wikipedia.org/api/rest_v1/page/summary/$2', title: 'title', description: 'extract', picture: 'thumbnail.source'},
  {id: 'github', pattern: /^https:\/\/github\.com\/([\w-]+)\/([\w.-]+)\/?$/, ask: 'https://api.github.com/repos/$1/$2', title: 'full_name', description: 'description', picture: 'owner.avatar_url'},
  {id: 'hacker-news', pattern: /^https:\/\/news\.ycombinator\.com\/item\?id=(\d+)/, ask: 'https://hacker-news.firebaseio.com/v0/item/$1.json', title: 'title'},
]

/** What to ask about a link: a site's interface, or else the page itself. The site contributed last comes first. */
export const askFor = (link: string, sites: readonly LinkSite[]): Asked => {
  const address = new URL(link).href
  for (const {pattern, ask, title, description, picture} of sites.toReversed()) {
    const found = pattern.exec(address)
    if (!found) continue
    // A `/` in a part of the address would lead to something else there.
    const filled = ask.replace(/\$(url|\d)/g, (_, name: string) => (name === 'url' ? encodeURIComponent(address) : (found[Number(name)] ?? '').replaceAll('/', '%2F')))
    return {address: filled, fields: {title, description, picture}}
  }
  return {address}
}
