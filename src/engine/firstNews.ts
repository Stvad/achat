import {urlOf} from './syncBrake'

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)
const partOf = (whole: unknown, name: string) => (isObject(whole) && isObject(whole[name]) ? whole[name] : {})
const read = async (message: Request | Response): Promise<unknown> => message.clone().json().catch(() => null)

/** Stands between the engine and the network, for whenever the engine asks for news without a position: at each start, and once the server has forgotten
 *  it. So that the list of devices is as new as the news, whoever was asked about until then counts as changed, and the engine asks for their keys once
 *  more. Until such news are here to their end, they stay noted. If achat is closed before, the engine has no position the next time either, and begins
 *  like this again. */
export const sayWhoMayHaveChanged = (send: typeof fetch): typeof fetch => {
  let askedAbout = new Set<string>()
  return async (input, init) => {
    const {pathname, searchParams} = urlOf(input)
    const [isLook, isFirst] = [pathname.endsWith('/keys/query'), pathname.endsWith('/sync') && !searchParams.has('pos')]
    if (!isLook && !isFirst) return send(input, init)
    const body = await read(new Request(input instanceof Request ? input.clone() : input, init))
    if (isLook) Object.keys(partOf(body, 'device_keys')).forEach(id => askedAbout.add(id))
    const answer = await send(input, init)
    if (isLook || !answer.ok || partOf(partOf(body, 'extensions'), 'e2ee').enabled !== true) return answer
    const news = await read(answer)
    if (!isObject(news) || !askedAbout.size) return answer
    const extensions = partOf(news, 'extensions')
    const e2ee = partOf(extensions, 'e2ee')
    const lists = partOf(e2ee, 'device_lists')
    const changed = [...new Set([...(Array.isArray(lists.changed) ? lists.changed as unknown[] : []), ...askedAbout])]
    askedAbout = new Set()
    return Object.defineProperty(Response.json({...news, extensions: {...extensions, e2ee: {...e2ee, device_lists: {...lists, changed}}}}), 'url', {value: answer.url || urlOf(input).href})
  }
}
