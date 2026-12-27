import {timelineButtonsFacet} from '@/app/extensionPoints'

/** Ways to get around in a conversation, from its lower right corner. */
export const timelineButtonsFeature = [
  timelineButtonsFacet.of({
    id: 'next-mention',
    show: ({mentions: {length: count}}) => (count ? {text: '@', label: `Go to ${count > 1 ? `the first of ${count} messages that mention` : 'the message that mentions'} you`, count: count > 1 ? count : 0} : null),
    run: ({mentions: [first], goTo}) => goTo(first),
  }),
  timelineButtonsFacet.of({
    id: 'way-back',
    show: ({away, canGoBack}) => (away && canGoBack ? {text: '↓ Back', label: 'Back to where you were'} : null),
    run: ({goBack}) => goBack(),
  }),
  timelineButtonsFacet.of({
    id: 'newest',
    show: ({away, canGoBack, below: {length: count}}) => (away && !canGoBack ? {text: '↓', label: `Go to the newest message${count ? `, ${count} new` : ''}`, count} : null),
    run: ({goToNewest}) => goToNewest(),
  }),
]
