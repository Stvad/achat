import type {Message} from '@/chat/api'
import {Formatted, Link} from '../text/Formatted'
import {useTextLinks} from '../text/textLinks'
import {cardOf} from './pullCard'

export const PullRequest = ({message}: {message: Message}) => {
  const find = useTextLinks(message.roomId)
  const {number, state, label, title, description, remarks, about, page, approve} = cardOf(message)!
  return (
    <article className="text pull-request" data-state={state}>
      <p className="pull-request-state"><b>{label}</b> <span className="quiet">#{number}</span></p>
      <h3><Formatted roomId={message.roomId} html={title} find={find} /></h3>
      {description && <blockquote><Formatted roomId={message.roomId} html={description} find={find} /></blockquote>}
      {remarks.map((html, i) => <p key={i} className="pull-request-remark"><Formatted roomId={message.roomId} html={html} find={find} /></p>)}
      {about && <p className="pull-request-remark quiet">{about}</p>}
      <p className="pull-request-links">
        {approve && <Link url={approve} words="">Approve and merge <small>on {approve.host}</small></Link>}
        <Link url={page} words="">See it on GitHub</Link>
      </p>
    </article>
  )
}
