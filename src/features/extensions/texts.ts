/** What achat says about extensions. Its tests look for these by name, so a text can be reworded here without touching a test. Keep it free of imports: the browser tests
 *  read it, too. What somebody else chose, such as a name, goes through `Theirs` or `plainly` where it's shown. */

// Buttons and single words
export const turnOn = 'Turn on'
export const turnOff = 'Turn off'
export const turnOffOnAll = 'Turn off on all my devices'
export const noThanks = 'No, thanks'
export const keepMine = 'Keep mine'
export const useThisVersion = 'Use this version'
export const update = 'Update'
/** After `update`, like the next one. */
export const andTurnOn = 'and turn on'
export const andAdd = 'and add'
/** After `goBackTo`. */
export const andTurnItOn = 'and turn it on'
export const add = 'Add'
export const addAnExtension = 'Add an extension'
export const addOne = 'Add one'
export const open = 'Open'
export const openIn = (chat: string) => `Open in ${chat}`
export const takeALook = 'Take a look'
export const seeWhatChanged = 'See what changed'
export const compare = 'Compare'
export const review = 'Review it'
export const reviewAll = 'Review them'
export const decide = 'Decide'
export const showCode = 'Show code'
export const hideCode = 'Hide code'
export const editCode = 'Edit the code'
export const askClaudeToChange = 'Ask Claude to change it'
export const useEverywhere = 'Use it everywhere'
export const sendACopy = 'Send a copy'
export const sendACopyThere = 'Send a copy there'
export const share = 'Share'
export const shareAgain = 'Share it again'
export const send = 'Send'
export const change = 'Change'
export const chooseAChat = 'Choose a chat'
export const anotherChat = 'Another chat'
export const remove = 'Remove'
export const removeForEveryone = 'Remove for everyone here'
export const allow = 'Allow'
export const notNow = 'Not now'
export const stop = 'Stop'
export const back = 'Back'
export const next = 'Next'
export const close = 'Close'
export const cancel = 'Cancel'
export const undoChanges = 'Undo my changes'
export const ok = 'OK'
export const tryAgain = 'Try again'
export const tryOneAgain = (chat: string) => `Try ${chat} again`
export const download = 'Download'
export const loading = 'Loading…'
export const loadingCode = 'Loading its code…'
export const oneMoment = 'One moment…'
export const goBackTo = (version: string) => `Go back to ${version}`
export const ifOff = '(off)'
export const extensions = 'Extensions'
export const yourExtensions = 'Your extensions'
export const extension = 'Extension'
export const extensionsHere = 'Extensions in this chat'

// Who and what
/** Of an extension whose name isn't known yet. */
export const anExtension = 'An extension'
export const noName = 'An extension without a name'
export const you = 'you'
export const times = (n: number) => (n === 2 ? 'twice' : `${n} times`)
export const lines = (n: number) => `${n.toLocaleString('en')} ${n === 1 ? 'line' : 'lines'}`
export const authorSays = 'What the author says'
export const authorSaysNothing = 'The author hasn’t said what it does.'
export const restOfMessage = 'The rest of the message'
export const sentBy = 'Sent by'
export const changedByYou = 'You changed this. The original was sent by'
export const notSure = 'achat can’t confirm that they sent it.'
/** After what's wrong with a message. */
export const maybeSomebodyElse = 'Someone else could have written this, including the code.'
export const fromSomeoneElse = 'This version is from someone else.'
export const yoursIsFrom = (name: string) => `Yours is from ${name}`
export const yoursIsNotFromThem = 'Yours didn’t come from them, as far as achat knows.'
export const sharedBy = (writer: string) => `Shared by ${writer}.`
export const sentAndSharedBy = (writer: string, sharer: string) => `Sent by ${writer}. According to the server, ${sharer} shared it here.`
export const notAllMayChange = 'Not everyone named here may still change extensions in this chat.'
export const notEncryptedSoUnsure = 'This chat isn’t encrypted, so its server could have changed who this is from, and the code.'

// What it is
export const whatItIs = 'An extension is a small program that changes how achat looks and works.'
export const inAChat = 'Those of a chat work only there, and only for people who turn them on.'
export const countsEverywhere = 'Your choice counts on all your devices.'
export const chatHasNone = 'This chat has none yet.'
export const inSettings = 'Small programs that change how achat looks and works.'
export const howManyOn = (n: number) => `${n} ${n === 1 ? 'is' : 'are'} on.`

// The warning. Its words are the owner's (decision 18), and texts.test.ts has them once more.
export const danger = 'This code can do anything you can do in achat, on all your devices.'
export const dangerReads = 'It can read all your chats and everything you type, even what you never send. It can pass that on, and write as you.'
export const dangerRules = 'achat’s rules, such as sending only when you tap, don’t stop code that means harm. Turning it off doesn’t undo what it did.'
export const dangerTrust = 'Only turn on code by someone you’d trust with all of your chats, and with your name.'
/** For somebody who said yes to the version before, from the same person. */
export const dangerAsBefore = 'Like the version you have, it can do anything you can do in achat.'
export const dangerAsBeforeTrust = 'Only take it from someone you’d trust with all of your chats, and with your name.'
export const onlyThisCode = 'Only this exact code will run.'
export const newOneAsks = 'A new version asks you first.'

// How one is doing
export const states = {
  new: 'Not on yet.',
  waiting: 'Waiting for you to look at it.',
  off: 'Off.',
  stuck: 'Off, because achat froze while it was running.',
  safe: 'Paused, because you started achat without extensions.',
  slow: 'Stopped for being too slow. It starts again the next time you open achat.',
  broken: 'Stopped, because something in it couldn’t be shown. It starts again the next time you open achat.',
  failed: 'On, but it didn’t start.',
  starting: 'Starting…',
  missing: 'On, but this device doesn’t have its code yet.',
  lost: 'On, but the server lost its code. Open achat on another device that has it, and it comes back by itself. If none has it, add it again from where you got it.',
  on: 'On.',
  own: 'On.',
}
export const offForYou = 'It’s off for you.'
export const yoursIsWaiting = 'Yours is waiting for you to look at it.'
export const stillUsing = {yours: 'You’re still using yours.', it: 'You’re still using it.', before: 'You’re still using the one before.'}
export const theOneYouHave = (state: string) => `The one you have: ${state}`
export const newVersion = 'New version.'
export const anotherVersion = 'This is another version.'
export const chatHasAnother = 'The chat has another version.'
export const youHaveThis = 'You have this version.'
export const stillOnAsYourOwn = 'It’s still on here, because you have it as your own.'
export const stillOnInEveryChat = 'It’s still on here, because you have it in every chat.'
export const whatWentWrong = 'What went wrong'
export const whatDoesNotWork = 'What doesn’t work'
export const canKeepRunning = 'What it started, such as a timer, can keep running until you reopen achat.'
export const beforeCanKeepRunning = 'What the version before started, such as a timer, can keep running until you reopen achat.'
export const reopen = 'Reopen achat'
export const startedWithout = 'You started achat without extensions.'
export const startWith = 'Start it with them'
export const doesNotWork = 'Doesn’t achat work properly?'
export const startWithout = 'Start it without extensions'
export const stillChangeNotifications = 'Your extensions may still change how notifications look.'

// On a chat's page
export const chatHasSeveral = (name: string, times: string, shared: string) => `This chat has “${name}” ${times}, shared ${shared}.`
export const by = (who: string) => `by ${who}`
export const gettingAnother = 'This chat is getting another version.'
export const couldNotConfirm = 'You chose to update without asking, but achat couldn’t confirm this version. So it asks.'
export const maybeOlder = 'achat can’t tell whether this is newer than yours.'
export const maybeOlderBecause = 'It may be older, or you may have missed versions in between.'
export const swappedButYoursRuns = 'The server now gives other code for this, or calls it another version. You’re still running what you turned on, and that’s what you see here.'
export const swapped = 'This isn’t what you turned on before, and nobody has shared a new version. The server may have changed it.'
export const serverLostIt = 'The server lost this code.'
export const serverLostItBut = 'Yours still works, but nobody else can turn it on.'
export const someoneCanShareAgain = 'Someone who has it on and may change extensions here can share it again.'
export const gotAnotherWhileReading = 'The chat got another version while you were reading. What you see is the one before.'
export const usingTheNewOne = 'You’re using the new one.'
export const itCameWithoutAsking = 'It came without asking.'
export const showTheNewOne = 'Show the new one'
export const updatesYours = 'This updates yours, wherever you have it.'
export const nextPageAsksWhere = 'On the next page, you choose which other chats get it, too.'
export const yoursCameWithoutAsking = 'Yours came without asking, and you haven’t looked at it yet.'
export const askRemoveForEveryone = (name: string) => `Remove “${name}” for everyone in this chat?`
export const askRemoveNamelessForEveryone = 'Remove this extension for everyone in this chat?'
export const removeForEveryoneMeans = 'It stops for everyone who uses it from here. People who also have it for themselves keep theirs.'
export const waitingVersion = 'The version you have'
export const waitingVersionIsOther = 'You have another version than this chat.'
export const waitingVersionWaits = 'It doesn’t run on this device until you’ve looked at it.'
export const waitingVersionCode = 'Code of the version you have'
export const newVersionHere = 'There’s a new version of an extension in this chat'
export const extensionHere = 'There’s an extension in this chat'
export const extensionWaitsHere = 'An extension in this chat is waiting for you'
export const extensionUpdatedHere = 'An extension in this chat updated without asking, as you allowed'
export const everyoneMay = 'Everyone here can share and change extensions'
export const everyoneMayMeans = 'That includes replacing and removing the ones here. Each person still decides what runs for them.'
export const onlySomeMay = 'Right now only people whose role allows it can, such as admins.'
export const askEveryoneMay = (chat: string) => `Let everyone in “${chat}” share and change extensions?`
export const askEveryoneMayMeans = 'That includes people who join later. They can also replace extensions here, or remove them for everyone.'
export const eachStillDecides = 'Each person still decides what runs for them.'
export const justForYouHere = 'Also on here, just for you'
export const onInEveryChat = 'On in every chat.'
export const areOnInEveryChat = (names: string, n: number) => `${names} ${n === 1 ? 'is' : 'are'} on in every chat.`
export const turnOffHere = 'Turn off here'
export const turnOneOffHere = (name: string) => `Turn off here: “${name}”`
export const openInYours = (name: string) => `Open “${name}” in “Your extensions”`

// Changing a chat's extension, or sharing another one there
export const removedMeanwhile = 'Someone removed this extension from the chat since you started. You can still share yours.'
export const askShare = (name: string, chat: string) => `Share “${name}” with “${chat}”?`
export const anotherMeanwhileTooLarge = (size: string) => `Someone shared another version here since you started, which is ${size}, so achat hasn’t downloaded it.`
export const anotherMeanwhileUnreadable = 'Someone shared another version here since you started, and achat couldn’t read it.'
export const anotherMeanwhileBy = (name: string) => `Since you started, this chat got another version, shared by ${name}.`
export const yoursReplacesTheirs = 'Yours hasn’t been sent yet. If you go on, yours replaces theirs.'
export const thatVersion = 'that version'
export const allOfThatVersion = 'All of that version'
export const sendsCode = 'This sends the code to the chat as a message. Everyone there can look at it and decide.'
export const staysOffForYou = 'For you it stays off.'
export const onRightAway = 'For you it’s on right away.'
export const chatHasAnotherCalled = (name: string) => `This chat has another one called “${name}”.`
export const thenTwoWithThatName = 'If you go on, it has two with that name.'
export const shareWithAChat = 'Share with a chat'
export const checkingChat = 'Checking what this chat has…'
export const whichToReplace = (name: string, times: string) => `This chat has “${name}” ${times}. Which one should this replace?`
export const theOneYouShared = 'The one you shared'
export const theOneSharedBy = (name: string) => `The one shared by ${name}`
/** After `theOneYouShared` or `theOneSharedBy`. */
export const onDay = (day: string) => `on ${day}`
export const chatHasThis = 'This chat already has this version, so no message is sent.'
export const replacesThere = 'This replaces the version that’s there'
/** After `replacesThere`. */
export const whichIsSharedBy = (name: string) => `, shared by ${name}`
export const usersAreAsked = 'Everyone who uses it is asked about the new one, except people who update without asking.'
export const chatGetsMessage = 'The chat gets a message.'
export const eachDecidesToTurnOn = 'Each person decides whether to turn it on.'
export const onThereRightAway = 'For you it’s on there right away.'
export const yoursStays = 'Yours stays as it is.'
export const maybeTwice = (name: string, unread: number) =>
  `achat can’t read ${unread === 1 ? 'one of this chat’s extensions. If it’s' : `${unread} extensions in this chat. If one of them is`} “${name}” too, the chat will have it twice.`
export const worksOnlyPartly = 'Part of this works only in your own extensions, and not in a chat’s. Its page there says what.'
export const theySeeYouNot = (name: string) => `They’ll see that you shared it, but not that it came from ${name}.`
export const checkFirst = 'Check the code first. It can contain private things, such as the name or address of a chat.'
export const allOfThisCode = 'All of this code'
export const mayNotChange = (chat: string) => `You can’t change extensions in “${chat}”. An admin can allow it for everyone there, on the chat’s page “Extensions”.`
export const justChanged = 'The extensions in this chat just changed, so nothing was sent. Look at what happens now, and try again.'
export const chooseFirst = 'Choose first which one this replaces.'

// Adding one on a chat's page
export const addTo = (chat: string) => `Add an extension to “${chat}”`
export const askAddTo = (name: string, chat: string) => `Add “${name}” to “${chat}”?`
export const onlySomeMayShare = 'Only people whose role allows it can share extensions here. You can add one just for yourself.'
export const someMayBeMissing = 'This device doesn’t use your extensions yet, so some may be missing here.'
export const oneOfYours = 'One of yours'
export const somethingNew = 'Something new'
export const askClaudeToMake = 'Ask Claude to make one'
export const pasteOrChoose = 'Paste code or choose a file'
export const onAlready = 'On for you already.'
export const asksAgainIn = (chats: string) => `Once it’s here too, it asks you again before it updates in ${chats}.`
export const justMe = 'Just me'
export const oneJustForMe = (name: string) => `Just me: “${name}”`
export const everyoneHere = 'Everyone here'
export const oneForEveryoneHere = (name: string) => `Everyone here: “${name}”`
export const notLookedAt = 'You haven’t looked at this version yet.'

// Who should have it
export const whoShouldHaveIt = 'Who should have it?'
export const nobodyElseIsTold = 'Nobody else is told.'
export const justMeEverywhere = 'Just me, everywhere in achat'
export const justMeInOne = 'Just me, in one chat'
export const everyoneInAChat = 'Everyone in a chat'
export const everyoneInAChatMeans = 'The chat gets a message, and each person decides for themselves. You need permission to change extensions there.'
export const turnOnFirst = 'Turn it on for yourself before you share it.'
export const onlyIn = (chats: string) => `Just for you, only in ${chats}. achat gives it nothing from your other chats.`
export const everywhereForYou = 'Just for you, everywhere in achat.'
export const everyoneIn = (chat: string) => `Everyone in ${chat}`
export const whichChat = 'Which chat?'

// What somebody reads before they add one
export const askAdd = (name: string) => `Add “${name}”?`
export const askUseInMore = (name: string) => `Use “${name}” in more chats?`
export const cannotTellYet = 'achat can’t tell yet whether you have this.'
export const youDoNotHaveThis = 'You don’t have this yet.'
export const nothingRunsUntil = 'Nothing runs until you add it.'
export const getsAllChats = (name: string) => `So far, achat gave “${name}” only this chat. Now it gets all your chats.`
export const messageWasEdited = 'This message was edited after it was sent.'
export const notVerified = (name: string) => `You haven’t verified ${name}.`
export const maybeInTheirName = 'Someone else could have sent this in their name.'
export const unknownWriter = 'achat can’t tell who wrote this.'
export const unknownWriterBecause = 'The chat it’s from isn’t encrypted, so its server could have changed the code or made all of it up. Read the code first, even if this looks like the answer you asked for.'
export const onAnotherDevice = (name: string) => `You have an extension called “${name}” on another device.`
export const decideFirst = 'Decide first whether this device uses your extensions.'
export const nothingHere = 'There’s nothing here.'
export const cannotTellAnyMore = 'achat can’t tell any more what’s in this message, so it won’t show it.'
export const cannotDecryptYet = 'achat can’t decrypt this message yet.'
export const noneInMessage = 'There’s no extension in this message.'
export const skipToEnd = 'Skip to the end'

// Updating the one that they have
export const askUpdate = (name: string) => `Update “${name}”?`
export const canAddItTo = (chats: string) => `You can add it to ${chats}, just for you.`
export const alsoAddedTo = (chats: string) => `It’s also added to ${chats}, just for you.`
export const replacesYours = (name: string) => `This replaces “${name}”, which you have,`
/** After `replacesYours`. */
export const onAllDevices = 'on all your devices.'
export const otherNameOtherExtension = 'With another name it’s another extension.'
export const chatsKeep = (chats: string, n: number, name: string) => `${chats} ${n === 1 ? 'keeps' : 'keep'} “${name}”.`
export const looksDifferent = 'This looks like a different extension with the same name.'
export const sentBefore = 'This was sent before the version you have.'
export const hadBefore = 'You’ve had this version before.'
export const youChangedYours = 'You’ve changed the version you have yourself.'
export const updatingDropsChanges = 'Your changes aren’t in this one, so updating drops them.'
export const yoursIsUpdated = 'Yours is updated.'
export const haveIt = (chats: string, n: number) => `${chats} ${n === 1 ? 'has' : 'have'} it.`
export const haveItAlready = (chats: string, n: number) => `${chats} ${n === 1 ? 'has' : 'have'} this version already.`
export const yoursIsNotUpdated = 'Yours isn’t updated yet.'
export const couldNotUpdate = (chat: string) => `${chat} couldn’t be updated.`
export const gotAnotherMeanwhile = 'It got another version meanwhile.'
export const cannotFindOut = 'achat couldn’t find out what it has.'
export const checkingChats = 'Checking which chats have it…'
export const shareToo = (n: number, isToo: boolean) => `Share it with ${n === 1 ? 'this chat' : 'these chats'}${isToo ? ' too' : ''}? Each person there decides.`
export const chatsToo = 'Chats that get it, too'
export const hasYourVersion = 'Has the version you have now.'
export const hasAnotherFrom = (who: string) => `Has another version, from ${who}.`
export const notAgreedToThat = 'You haven’t said yes to that one.'
export const isOnRightAway = (chats: string) => `For you, the one in ${chats} is on right away.`
export const goesOutInYourName = 'The code goes out in your name to each chat you tick. People who update without asking get it before they’ve seen it. Check it for private things first.'
export const hasThisAlready = (chat: string) => `${chat} already has this version.`
export const hasItMoreThanOnce = (chat: string, name: string) => `${chat} has “${name}” more than once, so it can’t be updated from here.`
export const onlyForYouThere = (chat: string) => `You can’t change extensions in ${chat}. There, the new one is only for you.`
export const unknownThere = (chat: string) => `achat couldn’t find out what ${chat} has, so it won’t get this version.`

// What changed
export const changedSince = (version: string) => `What changed since ${version}:`
export const addedAndRemoved = (added: string, removed: string) => `${added} added, ${removed} removed`
/** For `changedSince` and the like. */
export const versionYouHave = 'the version you have'
export const versionLastLookedAt = 'the version you last looked at'
export const versionBefore = 'the version before'
export const versionHadBefore = 'the version you had before'
export const versionFrom = (day: string) => `the version from ${day}`
export const scrollForAll = 'Scroll in it to see all of it'
export const unchangedLines = (n: number) => `${n.toLocaleString('en')} lines unchanged`
/** For screen readers, before lines of each kind. */
export const spoken = {same: 'Unchanged:', gone: 'Removed:', new: 'Added:'}
export const comparing = 'Comparing…'
export const tooDifferent = (version: string) => `Too much is different to compare with ${version}.`
export const tooDifferentSoAll = 'Too much is different to compare, so here’s all the code.'
export const onlyWhatChanged = 'Show only what changed'
export const showAllCode = 'Show all the code'

// Code
export const code = 'Code'
export const invisibleCharacters = (n: number) => `This code has ${n === 1 ? '1 invisible character. It’s marked in the code by its number' : `${n.toLocaleString('en')} invisible characters. They’re marked in the code by their numbers`}`
export const longCode = (size: string, lines: string) => `The code is ${size}, about ${lines} lines on a phone: scroll in it to see all of it`
export const readsOnlyInSight = 'A screen reader reads only what’s in sight there, so scroll on for the rest'
export const part = (nth: number, n: number) => `Part ${nth} of ${n}`
export const spaces = (n: string) => `${n} spaces`
export const emptyLines = (n: string) => `${n} empty lines`
export const blanks = (n: string, lineEnds: number) => `${n} blank characters${lineEnds ? `, with ${lineEnds === 1 ? 'a line end' : `${lineEnds.toLocaleString('en')} line ends`} among them` : ''}`
export const chooseAFile = 'Choose a file'
export const tooLongToEdit = 'This is too long to edit here. Edit it somewhere else, then choose the file.'
export const askReplaceCode = (file: string) => `Replace the code that’s here with “${file}”?`
export const replace = 'Replace'
export const codeIsLost = 'What’s here now is lost then.'
export const askStartOver = 'Delete this code and start over?'
export const startOver = 'Start over'
export const unreadableFile = 'achat can’t read this file. It has to be plain text (UTF-8).'
export const codeNeedsName = 'This code has no name. It needs a comment at the top with a @name and a @description.'
export const noCodeYet = 'This device doesn’t have its code yet.'
export const theCode = 'The code'
export const progress = (bytes: string, size: string) => `${bytes} of ${size}`
export const cancelled = 'Cancelled.'
export const noAnswerInTime = 'The server didn’t answer in time.'
export const codeId = 'Code ID'
export const showLess = 'Show less'
export const showAll = 'Show all'
export const codeIdMeans = 'If somebody else’s is different, their code is different.'
export const sameCodeAsIn = (chats: string) => `The same code as in ${chats}.`
export const notYourCode = 'Different code from yours.'

// Code that waits
export const notKept = 'achat couldn’t save this code on your device, which may be full. Add it or copy it before you close achat.'
export const unfinished = 'You have unfinished code here, but achat can’t read it right now.'
export const deleteIt = 'Delete it'
export const askDeleteUnfinished = 'Delete the code you haven’t added yet?'
export const askDeleteUnfinishedMeans = 'achat can’t read it right now, so it can’t show you what it is. It’s lost for good then.'
export const deleteForGood = 'Delete'
export const keepIt = 'Keep it'
export const lostWithItsChat = (which: string) => `${which} isn’t added yet, and the chat it’s from has lost its code. It’s gone then.`
export const changesAreLost = (which: string) => `You’ve changed ${which} and haven’t added it yet. Your changes are lost then.`
export const writtenIsLost = (which: string) => `You’ve written ${which} and haven’t added it yet. What you wrote is lost then.`
/** For `changesAreLost` and `writtenIsLost`, without a name. */
export const extensionWithoutName = 'an extension'
export const codeForAnExtension = 'code for an extension'
export const askOpenInsteadOfUnread = (name: string) => `Open “${name}” instead of the code that you haven’t added yet?`
export const askOpenNamelessInsteadOfUnread = 'Open this code instead of the one that you haven’t added yet?'
export const unreadIsLost = 'achat can’t read that right now, so it can’t show you what it is. It’s lost then.'
export const askOpenInstead = (name: string, waiting: string) => `Open “${name}” instead of “${waiting}”?`
export const askOpenSameInstead = (name: string) => `Open this “${name}” instead of yours?`
export const askOpenNamelessInstead = 'Open this code instead of yours?'
export const openOne = (name: string) => `Open ${name}`
export const openThisOne = 'Open this one'
export const goOnWith = (name: string) => `Go on with ${name}`
export const goOnWithYours = 'Go on with yours'
export const askOtherCode = 'Start over with other code?'

// All that they have
export const staysHereUntilDecided = 'What you turn on stays on this device until you’ve decided below.'
export const onForAllDevices = 'What you turn on here is on for you on all your devices.'
export const youHaveNone = 'You don’t have any yet.'
export const notFollowing = 'This device doesn’t use your extensions yet. What you change here stays on this device.'
export const notToldYet = 'Your other devices don’t have your latest changes yet. achat sends them as soon as it can.'
export const notToldWithoutKey = 'For now, what you change here stays on this device. Your other devices get it once achat is online and you’ve entered your recovery key here, in Settings under “Recovery”.'
export const onlyInShared = (chat: string) => `Only in ${chat}, where each person decides whether to turn it on`
export const everywhereInAchat = 'Everywhere in achat'
export const askUseHere = 'Use your extensions on this device too?'
export const asksAgain = 'Your list of extensions was reset, so this device asks again.'
export const asksOnce = 'Each device asks this once.'
export const yesMeansAll = 'If you say yes, this device gets all of these, and from then on everything you change on any of your devices.'
export const staysOnUntilDecided = 'Until you decide, what’s on here stays on.'
export const onlyWhatIsOnHere = 'Until then it runs only what you’ve turned on here.'
export const maybeNotLatest = 'achat can’t check whether the server shows your latest list. If one is missing, or is on that shouldn’t be, look at your other device first.'
export const runsNewVersionsBy = (names: string) => `New versions by ${names} run without asking you, before you’ve seen them.`
export const staysOffUntilSeen = 'It stays off here until you’ve seen its code.'
export const notHere = 'Not on this device'
export const useHereToo = 'Use them here too'
export const sharedWithEveryone = (chat: string) => `In ${chat}, shared with everyone there.`
export const repliesThere = 'Replies by itself there.'
export const updatesWithoutAsking = 'Updates without asking.'
/** For screen readers. `label` is what's on the button. */
export const offIn = (label: string, chat: string) => `${label}${label === turnOff ? '' : label === noThanks ? ': leave off' : ':'} the extension from ${chat}`
export const everywhere = 'everywhere'
export const inChats = (chats: string) => `in ${chats}`
export const onWhere = (where: string) => `On ${where}.`
export const onAndShared = (where: string, chats: string) => `On ${where}, and shared with ${chats}.`
export const troubleEverywhere = (state: string) => `Everywhere: ${state}`
export const troubleInChats = (chats: string, state: string) => `In ${chats}: ${state}`
export const whichVersion = 'Which version?'
const NUMBERS = ['two', 'three', 'four']
export const askWhichVersion = (n: number) => `You have ${NUMBERS[n - 2] ?? n} versions of this. Which one do you want?`
export const eachGoesOn = 'Until you choose, each goes on where it is.'
export const theVersionIn = (chat: string) => `${chat}’s`
export const yourVersion = 'Yours'
export const yourVersionIn = (chats: string) => `Yours in ${chats}`
export const yourVersionEverywhere = 'Yours, everywhere'
/** After a version's name, such as `yourVersion`. */
export const fromDay = (day: string) => `, from ${day}`
export const askRemove = (name: string) => `Remove “${name}” from all your devices?`
export const removeMeansInChats = 'It also stops for you in the chats where you have it. The others there keep it.'
export const removeMeans = 'It stops working for you. To have it again, you’d have to add it anew.'
export const hasAnother = (chat: string) => `“${chat}” has another version.`
export const yoursGoesOnThere = 'Yours goes on there.'
export const onlyHereForNow = 'This is on only on this device for now,'
/** After `onlyHereForNow`. */
export const onlyHereBecause = 'because it doesn’t use your extensions yet.'
export const listWasReset = 'Your list of extensions was reset'
export const notOnThisDevice = 'Your extensions aren’t on this device yet'
export const youAreBackTo = (version: string) => `You’re back to ${version}.`

// Sending a copy
export const sendACopyOf = (name: string) => `Send a copy of “${name}”`
/** Goes out with a file. */
export const forAchat = (name: string) => `An extension for achat: “${name}”`
export const cannotSendThere = 'Nothing can be sent to this chat any more. Choose another one.'
export const fileAlong = 'The file that goes along'
export const turnsNothingOn = 'This turns nothing on for anybody. Whoever gets it can look at it and decide. If you change yours later, they aren’t told.'

// Pictures
export const picturesFromAuthor = 'Pictures from the author'
export const fromEarlierVersion = 'From an earlier version'
export const pictureFromAuthor = 'Picture from the author'
export const nthPicture = (nth: number, n: number) => `Picture ${nth} of ${n} from the author`
export const pictureLost = 'This picture couldn’t be loaded.'
export const sendPicturesAlong = 'Send the pictures along'
export const sentWithoutPictures = 'Sent without its pictures: the message would have been too long.'
export const sentWithoutSome = (n: number) => (n === 1 ? 'Sent without one of its pictures: achat couldn’t get or upload it.' : `Sent without ${n} of its pictures: achat couldn’t get or upload them.`)

// Under a message
export const youHaveIt = {on: youHaveThis, off: 'You have this version. It’s off.', waiting: 'You have this version. It’s waiting for you to look at it.', 'not working': 'You have this version, but it isn’t working.'}
export const youHaveItChanged = 'You have this version, with your own changes.'
export const youHaveAnother = 'You have another version.'
export const isInAChat = (chat: string) => `It’s in ${chat}, but not on for you.`
export const youDoNotHaveIt = 'You don’t have it.'
export const chatUsesAnother = 'This chat uses another version.'
export const youHaveThatOne = 'You have that one.'

// Versions of a chat's one
export const versions = 'Versions'
export const showVersion = 'Show this version'
export const hideVersion = 'Hide this version'
export const showMore = 'Show more'
export const unknownDay = 'On an unknown day'
export const accordingToServer = (name: string) => `According to the server, ${name} shared it here.`
export const youHaveThisOne = 'You have this one.'
export const itIsOff = 'It’s off.'
export const youHadThisOne = 'You had this one before.'
export const serverGivesOther = 'The server now gives other code for this.'
export const cannotBeFound = 'It can’t be found.'
export const notCompared = 'achat hasn’t compared it with the version before.'
export const cannotCompare = 'achat can’t show what changed, because it can’t read the version before.'
export const sameCodeAsBefore = 'It has the same code as the version before.'
export const notEncryptedSoUnsureOfAll = 'This chat isn’t encrypted, so its server could have changed who these are from, and the code.'
export const yoursIsNotInList = 'You have or had a version here that isn’t in this list.'
export const isFirst = 'Its message says that it’s the first one.'
export const cannotFindBefore = 'achat can’t find the ones before.'
export const cannotReadNow = 'achat can’t read the version that this chat has.'

// Who has a chat's one on
/** Wherever somebody turns on what a chat has. What they have just for themselves isn't told. */
export const everyoneSees = 'Everyone in this chat can see that you have it on, and which version.'
export const everyoneThereSees = 'Everyone there can see that you have it on, and which version.'
export const whoHasIt = 'Who has it'
export const hideWho = 'Hide'
export const onForNobody = 'Nobody here has it on.'
export const onForNobodyKnown = 'Nobody here has it on, as far as achat knows.'
export const onForAll = (all: number) => `On for all ${all} people here.`
export const onForSome = (n: number, all: number) => `On for ${n} of ${all} people here.`
export const onForAtLeast = (n: number, all: number) => `On for at least ${n} of ${all} people here.`
/** In the list of versions, besides oneself. */
export const onForOthers = (n: number) => `On for ${n === 1 ? 'one other person' : `${n} others`} here, as their achat says.`
export const chatsVersion = 'This chat’s version'
export const theirVersionFrom = (moment: string) => `Version from ${moment}`
export const unknownVersion = 'Another version'
export const otherVersions = 'Other versions'
export const notOn = 'Not on'
export const notKnown = 'Not known'
export const notKnownMeans = 'Their achat hasn’t said. They may not have turned one on here, or use another app.'
export const oneself = 'You'
export const andMore = (n: number) => `and ${n} others`
export const nobodyCanCheck = 'Each person’s achat tells this chat by itself. Nobody can check whether it’s true.'

// Replying by itself
export const askReplies = 'May it reply by itself?'
export const askRepliesIn = (name: string, chat: string) => `Let “${name}” reply by itself in “${chat}”?`
export const repliesUnseen = (isOfRoom: boolean) => `It will reply to new messages there in your name, and you won’t see a reply before it’s sent. Only on this device, while achat is open${isOfRoom ? ' and once you’ve opened this chat' : ''}.`
export const repliesAreMarked = 'In achat, everyone sees that an extension sent it. Other apps may show it like a message from you. Usually nobody gets a notification.'
export const writersDecide = 'Whoever writes there decides what it replies to'
/** After `writersDecide`. */
export const anyoneMayJoin = ', and people may be able to join without an invitation'
export const manyPeople = (n: number) => `, and that’s ${n} people`
export const repliesEnd = (isOpen: boolean) => `All extensions together send at most ten replies an hour there. This ends when you turn the extension off${isOpen ? ' or when it gets a new version' : ', when it gets a new version, or when people can join without an invitation'}.`
export const allowRepliesAgain = 'The version you have may reply by itself. You’ll have to allow that again for this one.'
export const allowRepliesAgainIfBack = 'The version you have may reply by itself. You’ll have to allow that again if you go back.'
export const allowRepliesForThis = 'It can’t reply by itself until you allow that for this version.'
export const repliesIn = (chat: string) => `Replies by itself in ${chat}, on this device`
export const letItReply = 'Let it reply by itself…'
export const sentByProgram = 'Sent by a program'
export const sentByYours = (name: string) => `Sent by your extension “${name}”`
export const sentByExtension = (name: string) => `Sent by an extension “${name}”`

// Updating without asking
export const updateWithoutAsking = 'Update without asking…'
export const askWithoutAsking = 'Update without asking?'
export const askWithoutAskingIn = (name: string, chat: string) => `Let “${name}” in “${chat}” update without asking you?`
export const runsBeforeSeen = 'New code will run before you’ve seen it,'
/** After `runsBeforeSeen`. */
export const runsBeforeSeenMeans = 'on all your devices, whenever achat is open and you’ve opened this chat since it started. It can do anything you can do in achat: read all your chats and what you type, pass it on, and write as you. Going back to an older version doesn’t undo what it did.'
export const forVersionsBy = 'This is for new versions by:'
export const theirAccounts = 'They may change extensions in this chat, and you’ve verified them. Anyone who gets into one of their accounts can do the same, and so can any extension that one of them runs. If they update without asking too, harmful code can spread from one person to the next.'
export const stillAskedAbout = 'You’ll still be asked about versions by these people, because you haven’t verified them:'
export const stillAskedAboutOthers = 'You’ll still be asked about versions by anyone else, including people who only get permission later. achat shows you afterwards what changed, unless that code hides it. Turning this extension off ends this.'
export const serverCallsItOther = 'The server now calls this a different version than when you turned it on. So achat can’t tell which one you have, and has to ask you about new ones.'
export const turnOffAndOn = 'Turn this extension off and on again first. Then achat knows for sure which version you have.'
export const unknownWhoMay = 'achat couldn’t find out who may change extensions in this chat. Try again later.'
export const onlyVerified = 'This works only with people you’ve verified. You haven’t verified those who may change extensions in this chat:'
export const onlyYouMay = 'Only you can change extensions in this chat.'
export const nobodyMay = 'Nobody can change extensions in this chat at the moment.'
export const alwaysAsk = 'Always ask me'
export const alwaysAskFirst = 'Always ask me first'
export const withoutAskingIfBy = 'Updates without asking, if the new version is by:'
export const notInChatNow = 'Someone who isn’t in this chat now'
export const asksNow = (name: string, chat: string) => `“${name}” asks you before it updates now, because you also have it outside “${chat}”.`
export const updatedWithoutAsking = 'Updated without asking'
export const gotVersions = (which: string, n: number) => `${which} got ${n === 1 ? 'a new version' : `${n} new versions`} without asking you, as you chose.`
/** For `gotVersions`. */
export const oneIn = (which: string, chat: string) => `${which} in “${chat}”`
export const lastNotRunning = 'The last one isn’t running on this device yet, because you’ve chosen since then to be asked.'
export const byWhom = (name: string) => `By ${name}`
export const differentNow = 'You have a different version now.'
export const cannotShowWithoutNew = 'achat can’t show what changed, because this device doesn’t have the new code.'
export const cannotShowWithoutOld = 'achat can’t show what changed, because this device doesn’t have the version you last looked at.'
export const sameAgain = 'The code is the same again as in the version you last looked at.'
export const ifBackOff = 'If you go back, you’ll have the version before, just for yourself, and it’s off.'
export const ifBack = 'If you go back, you’ll use the version before in this chat, just for yourself.'
export const ifBackThere = 'If you go back, you’ll use the version before in that chat, just for yourself.'
export const nextOnesAsk = 'The chat’s next versions ask you first.'
