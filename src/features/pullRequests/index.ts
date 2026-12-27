import {messageRenderersFacet} from '@/app/extensionPoints'
import {cardOf} from './pullCard'
import {PullRequest} from './PullRequest'
import './pullRequests.css'

export const pullRequestsFeature = messageRenderersFacet.of({id: 'pull-request', matches: message => cardOf(message) !== null, Component: PullRequest})
