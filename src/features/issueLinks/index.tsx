import {useEffect, useState} from 'react'
import {useChat, useChatData} from '@/app/context'
import {panelsFacet, textLinksFacet} from '@/app/extensionPoints'
import type {ChatApi} from '@/chat/api'
import {useAttempt} from '../useAttempt'
import {findRepository, ISSUE, toRepository} from './repository'
import './issueLinks.css'

const NAME = 'issue-links'
const repositoryOf = (chat: ChatApi, roomId: string) => toRepository(chat.roomData.read(roomId, NAME)?.repository)

const Settings = ({roomId, onClose}: {roomId: string; onClose: () => void}) => {
  const chat = useChat()
  const current = useChatData(c => repositoryOf(c, roomId), [roomId])
  const [typed, setTyped] = useState<string | null>(null)
  const [maySave, setMaySave] = useState<boolean | null>(null)
  const {busy, error, attempt} = useAttempt()
  useEffect(() => {
    // Not knowing isn't a no. The server has the last word anyway.
    chat.roomSettings.allowed(roomId).then(({change}) => setMaySave(change), () => setMaySave(true))
  }, [chat, roomId])
  const save = (content: () => {repository: string} | null) => attempt(async () => {
    await chat.roomData.save(roomId, NAME, content())
    onClose()
  })
  const typedRepository = () => {
    const repository = findRepository(typed ?? current ?? '')
    if (!repository) throw new Error('That isn’t a repository on GitHub. Write it like owner/name, or paste its address.')
    return {repository}
  }
  return (
    <form className="issue-links" onSubmit={event => {
      event.preventDefault()
      void save(typedRepository)
    }}>
      <p>{current ? <>In this conversation, #12 is a link to number 12 in <a href={`https://github.com/${current}`} target="_blank" rel="noreferrer noopener">{current}</a>.</>
        : 'Make #12 in this conversation a link to that issue or pull request on GitHub.'}</p>
      {maySave === false ? <p className="quiet">Only admins and moderators of this conversation can change this.</p> : <>
        <label>Repository<input value={typed ?? current ?? ''} onChange={e => setTyped(e.target.value)} placeholder="owner/name" autoCapitalize="none" autoCorrect="off" spellCheck={false} /></label>
        <p className="quiet">This is for everyone here who uses achat. The repository’s name isn’t encrypted, so the servers of this conversation can read it. They could change it too, but only to another one on GitHub.</p>
        {error && <p className="error" role="alert">{error}</p>}
        <div className="answers">
          {current && <button type="button" className="secondary" disabled={busy} onClick={() => void save(() => null)}>Turn off</button>}
          <button className="primary" disabled={busy || maySave === null}>{busy ? 'Saving…' : current ? 'Save' : 'Turn on'}</button>
        </div>
      </>}
    </form>
  )
}

export const issueLinksFeature = [
  textLinksFacet.of({
    id: 'github-issues', pattern: ISSUE,
    // GitHub sends numbers of pull requests on to those.
    address: (roomId, chat) => {
      const repository = repositoryOf(chat, roomId)
      return repository && `https://github.com/${repository}/issues/`
    },
  }),
  panelsFacet.of({id: 'issue-links', title: 'GitHub links', fromAbout: true, Component: Settings}),
]
