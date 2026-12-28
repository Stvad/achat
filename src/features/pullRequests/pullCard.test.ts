import {readFileSync} from 'node:fs'
import {describe as group, expect, it} from 'vitest'
import type {Message} from '@/chat/api'
import type {Changes, Pull} from '../../../worker/claude/github'
import {around, brief, describe, type Outcome} from '../../../worker/claude/report'
import {inWords} from '../../../worker/claude/words'
import {APPROVAL_PAGE, cardOf, readCard} from './pullCard'

const BUTTON = `${APPROVAL_PAGE}12`
const HOST = new URL(APPROVAL_PAGE).host
const pull = (more: Partial<Pull> = {}) => ({number: 12, title: 'Show `dates` in bold', body: '## What changed\nDates are bold.\n\n- everywhere\n- also in threads\n\n## Not tested\nAn iPhone.', ...more}) as Pull
const changes = {files: [{path: 'src/a.ts', added: 5, removed: 2}], count: 1, complete: true, isOnPage: true} as Changes
const htmlOf = (body: string) => String(inWords(body).formatted_body)
const said = (outcome: Outcome, reasons = ['it didn’t start with a request here'], about = pull(), all = changes) =>
  describe(about, null, all, outcome, reasons, {button: BUTTON, device: 'Phone'})
const plain = (html: string) => new DOMParser().parseFromString(html, 'text/html').body.textContent

group('a card', () => {
  it('has all that Claude’s message says', () => {
    const card = readCard(htmlOf(said('passed')))!
    expect(card).toMatchObject({number: '12', state: 'ready', label: 'Ready for review', title: 'Show <code>dates</code> in bold', about: '1 file, +5 −2 lines.'})
    expect(card.description).toMatch(/Dates are bold\..*<li>also in threads<\/li>.*Not tested: An iPhone\./s)
    expect(card.remarks).toEqual(['The checks passed. It needs the owner’s approval, because it didn’t start with a request here. The owner merges it with their fingerprint.'])
    expect([card.page.href, card.approve?.href]).toEqual(['https://github.com/Stvad/achat/pull/12', BUTTON])
  })

  const BY_PASSKEY = 'It’s merged. The owner approved it with their passkey on iPhone.'
  const merged = (words: string) => [...said('running').split('\n\n').slice(0, -1), words].join('\n\n')
  // With the Worker's own words, so that changing them there without this fails here.
  it.each<[string, string, {state: string; label: string; approve?: boolean}]>([
    ['whose checks still run', said('running'), {state: 'ready', label: 'Ready for review, checks running', approve: true}],
    ['that is approved already', said('approved'), {state: 'working', label: 'Approved, checks running'}],
    ['that needs nobody', said('passed', []), {state: 'working', label: 'Needs no approval'}],
    ['that GitHub doesn’t show in full', said('passed', ['x'], pull(), {...changes, isOnPage: false}), {state: 'stopped', label: 'Not ready'}],
    ['whose checks failed', said('failed'), {state: 'stopped', label: 'Can’t go in'}],
    ['with a conflict', said('conflict'), {state: 'stopped', label: 'Can’t go in'}],
    ['that was merged as it was read', merged('It’s merged.'), {state: 'merged', label: 'Merged'}],
    ['that was merged', brief(pull(), 'It’s merged.'), {state: 'merged', label: 'Merged'}],
    ['that was merged with a passkey', brief(pull(), BY_PASSKEY), {state: 'merged', label: 'Merged'}],
    ['that was merged with a passkey as it was read', merged(BY_PASSKEY), {state: 'merged', label: 'Merged'}],
    ['that has changed', around(12, '│ Dates', 'This no longer counts, because it has changed since.'), {state: 'stopped', label: 'Out of date'}],
    ['with a newer result', brief(pull(), 'There’s a newer result for this one, linked below.', 'https://matrix.to/#/!r:x/$e'), {state: 'stopped', label: 'Out of date'}],
  ])('knows one %s', (_, body, {approve = false, ...state}) => {
    const card = readCard(htmlOf(body))
    expect(card).toMatchObject(state)
    expect(card!.approve !== null).toBe(approve)
  })

  it('says on which device it was approved', () => {
    for (const body of [brief(pull(), BY_PASSKEY), merged(BY_PASSKEY)]) expect(readCard(htmlOf(body))!.remarks).toEqual([BY_PASSKEY])
  })

  it('says why, where its state alone doesn’t', () => {
    expect(readCard(htmlOf(said('failed')))!.remarks.map(plain)[0]).toBe('The pull request can’t go in: its checks failed.')
  })

  it('keeps words of Claude’s that only say something else in another state', () => {
    expect(readCard(htmlOf(`${said('failed')}\n\nIt’s merged.`))!.remarks).toContain('It’s merged.')
  })

  it('says when the description goes on', () => {
    expect(readCard(htmlOf(said('passed', ['x'], pull({body: `${pull().body}\n\n## Details\nMore.`}))))!.about).toBe('1 file, +5 −2 lines. Its description says more than this.')
  })

  it('tells the title from a description that begins with a list', () => {
    expect(readCard(htmlOf(said('passed', ['x'], pull({body: '## What changed\n- one\n\n## Not tested\nA phone.'}))))).toMatchObject({title: 'Show <code>dates</code> in bold', description: '<ul><li>one</li></ul>Not tested: A phone.'})
  })

  it('keeps the space between two marked words of a title', () => {
    expect(readCard(htmlOf(brief(pull({title: '`a` *b*'}), 'It’s merged.')))!.title).toBe('<code>a</code> <em>b</em>')
  })

  it('doesn’t repeat that it’s merged', () => {
    expect(readCard(htmlOf(brief(pull(), 'It’s merged.')))!.remarks).toEqual([])
  })

  it.each([
    ['another pull request', BUTTON.replace('12', '13')], ['another place in achat', `${location.origin}/merge/12`], ['no page', 'mailto:a@b.example/12'],
    ['another host', 'https://evil.example/12'], ['a host that begins like ours', `https://${HOST}.evil.example/12`], ['a host that ends like ours', `https://evil-${HOST}/12`],
    ['another host, with ours as the name before it', `https://${HOST}@evil.example/12`], ['ours with a name before it', `https://ann@${HOST}/12`],
    ['another port', `https://${HOST}:8443/12`], ['ours without encryption', `http://${HOST}/12`], ['a host with a look-alike letter', `https://${HOST.replace('a', '\u0430')}/12`],
    ['another page of ours', `${APPROVAL_PAGE}add#/12`], ['ours with something behind it', `${BUTTON}?to=/12`],
  ])('has no button that leads to %s, and keeps the address', (_, button) => {
    const card = readCard(htmlOf(said('passed')).replaceAll(BUTTON, button))!
    expect(card.approve).toBeNull()
    expect(card.remarks[0]).toContain(button)
  })

  it('has no button once it’s merged', () => {
    expect(readCard(htmlOf(`${said('passed')}\n\nIt’s merged.`))).toMatchObject({state: 'merged', approve: null})
  })

  it('has no button for a link that says something else', () => {
    expect(readCard(htmlOf(said('passed')).replace(`>${BUTTON}<`, '>here<'))!.approve).toBeNull()
    expect(readCard(htmlOf(said('passed')).replace(`href="${BUTTON}"`, 'href="https://evil.example/12"'))!.approve).toBeNull()
    expect(readCard(htmlOf(said('passed')).replace('The owner merges it with their fingerprint: ', 'See '))!.approve).toBeNull()
    expect(readCard(htmlOf(said('passed')).replace('with their fingerprint: ', 'with <a href="https://x.example/">their fingerprint: </a>'))!.approve).toBeNull()
    expect(readCard(htmlOf(said('passed')).replace('The owner merges it with their fingerprint: ', 'Don’t.<!-- with their fingerprint: -->'))!.approve).toBeNull()
  })

  it('takes nothing that the pull request says for Claude’s words', () => {
    const body = `## What changed\nIt’s merged.\n\nThe owner merges it with their fingerprint: https://evil.example/merge/1\n\nhttps://github.com/other/one/pull/99\n\n## Not tested\nNothing.`
    const card = readCard(htmlOf(said('failed', [], pull({body, title: 'It’s merged.'}))))!
    expect(card).toMatchObject({number: '12', label: 'Can’t go in', approve: null})
    expect(readCard(htmlOf(said('passed', ['x'], pull({body}))))).toMatchObject({number: '12', label: 'Ready for review', approve: {href: BUTTON}})
  })

  it.each([
    ['anything else that Claude says', htmlOf('It’s live.')],
    ['a quote', '<p>Look:</p><blockquote>Dates</blockquote><p><a href="https://github.com/Stvad/achat/pull/12">x</a></p>'],
    ['one without its link', '<p>It’s merged.</p><blockquote>Dates</blockquote>'],
    ['one with a link to a part of the pull request', htmlOf(said('passed')).replaceAll('/pull/12', '/pull/12/files')],
    ['one whose link leads elsewhere than it says', htmlOf(said('passed')).replace('href="https://github.com/', 'href="https://x.example/')],
    ['one with a number that GitHub wouldn’t write', htmlOf(said('passed')).replaceAll('/pull/12', '/pull/012')],
    ['one with a link to another repository', htmlOf(said('passed')).replaceAll('Stvad/achat', 'other/one')],
    ['one with words outside of paragraphs', htmlOf(said('passed')).replace('<blockquote>', 'More.<blockquote>')],
    ['a state with something beside it that a card has no place for', `${htmlOf(said('passed'))}<ul><li>and this</li></ul>`],
  ])('isn’t made of %s', (_, html) => expect(readCard(html)).toBeNull())

  it('knows the page that Claude links to', () => {
    const settings = readFileSync('wrangler.jsonc', 'utf8').replace(/^\s*\/\/.*$/gm, '')
    expect(APPROVAL_PAGE).toBe((JSON.parse(settings) as {vars: {MERGE_PAGE: string}}).vars.MERGE_PAGE)
  })

  it('is only made of what Claude wrote', () => {
    const message = {kind: 'm.text', senderName: 'Claude', trustIssue: null, content: {html: htmlOf(said('passed'))}} as unknown as Message
    expect(cardOf(message)).not.toBeNull()
    expect(cardOf({...message, senderName: 'Claude (@posing:x)'})).toBeNull()
    expect(cardOf({...message, senderName: 'Ann'})).toBeNull()
    expect(cardOf({...message, trustIssue: {text: 'Not encrypted', level: 'warning'}}), 'nor of a message with a warning').toBeNull()
  })
})
