// The page on which the owner reads a change and merges it with a passkey. It only shows and passes
// on: what counts is decided by merge/door.ts, from what the passkey signed.
//   …/7          a pull request
//   …/devices    who may merge
//   …/add#code   lets this device in

const MINUTE = 60_000
const GITHUB = 'https://github.com/Stvad/achat/pull/'
const [main, said] = [document.querySelector('main'), document.querySelector('#said')]
const MERGED = 'This is merged.'
const CLOSED = 'This was closed without merging.'
const MERGED_OTHER = 'This is merged, but it had changed since you last read it here.'
const CHANGED = 'It has changed since you opened this. Please read it again.'
const NO_ANSWER = 'achat doesn’t answer. Please try again in a minute.'
const MAY_CLOSE = 'You can close this page. If it doesn’t work out, the chat says so.'
const ON_ITS_WAY = `It’s on its way. ${MAY_CLOSE}`
const SECOND = 1000

const say = text => { said.textContent = text }
/** Everything on the page is made by this, so that no text can be more than text. */
const make = (tag, props, ...children) => {
  const element = Object.assign(document.createElement(tag), props)
  element.append(...children.filter(child => child !== null))
  return element
}
const show = (...parts) => main.replaceChildren(...parts.filter(part => part !== null))

const fromBase64Url = text => Uint8Array.from(atob(text.replaceAll('-', '+').replaceAll('_', '/')), char => char.charCodeAt(0))
const toBase64Url = buffer => btoa(String.fromCharCode(...new Uint8Array(buffer))).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '')

/** Throws what to say, with the `status` of the answer, or 0 if there was none. It's sent also if the page is closed right after. */
const call = async (path, body) => {
  const response = await fetch(path, {method: 'POST', body: JSON.stringify(body), redirect: 'error', keepalive: true}).catch(() => null)
  const answer = await response?.json().catch(() => null)
  if (!response?.ok) throw Object.assign(new Error(answer?.problem ?? NO_ANSWER), {status: response?.status ?? 0})
  return answer
}

const cancelled = what => error => {
  throw new Error(error.name === 'NotAllowedError' ? `Nothing was done: it was cancelled, or ${what}.` : `This device couldn’t do it: ${error.message}`)
}
/** Has the owner sign with a passkey, and has done what they signed. */
const sign = async challenge => {
  const {id, response} = await navigator.credentials.get({publicKey: {challenge: fromBase64Url(challenge), rpId: location.hostname, userVerification: 'required'}})
    .catch(cancelled('this device has no passkey for this page yet. The owner lets one in with pnpm merge:device on their Mac'))
  return call('act', {id, clientData: toBase64Url(response.clientDataJSON), authenticatorData: toBase64Url(response.authenticatorData), signature: toBase64Url(response.signature)})
}

const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
/** What has become of an approval: false if the server has none, null if it doesn't say. Asked again until `isEnough`, or for `patience`. */
const follow = async (challenge, patience, isEnough) => {
  for (const end = Date.now() + patience; ; await wait(SECOND)) {
    const answer = await call('how', {challenge}).catch(({status}) => (status === 404 ? false : null))
    if (answer === false || (answer && isEnough(answer)) || Date.now() > end) return answer
  }
}
/** Has the owner approve what `challenge` stands for, and stays until it's done. Once the server has it, it goes on whatever
 *  becomes of this page. Returns why nothing was merged, or null, and whether that's for sure what came of it. */
const approve = async challenge => {
  try {
    await sign(challenge)
  } catch (error) {
    // Maybe only the answer got lost, now or the last time that this was pressed.
    if (error.status === undefined || !await follow(challenge, MINUTE / 2, () => true)) throw error
  }
  say(ON_ITS_WAY)
  // It's over within six minutes, one way or the other. The version before this one has nothing to ask, and was done by now.
  const answer = await follow(challenge, 7 * MINUTE, ({isOver}) => isOver)
  if (answer?.isOver) return [answer.problem, true]
  return [answer === false ? null : 'I can’t see how it ended. The chat shows it.', false]
}

/** A button that works once at a time, and says what went wrong. Nor does it work while it's on `hold`, and a press
 *  counts only from when it's ready. It never is `disabled`: that would take the focus from it. */
const button = (label, work) => {
  let [isBusy, isHeld, isTooEarly] = [false, false, false]
  const begin = () => { isTooEarly = isBusy || isHeld }
  const update = () => element.setAttribute('aria-disabled', isBusy || isHeld)
  const element = make('button', {type: 'button', hold: held => {
    isHeld = held
    update()
  }, onpointerdown: begin, onkeydown: event => {
    if (event.repeat) event.preventDefault() // or a key that's held down would press it again and again
    else begin()
  }, onclick: async () => {
    const counts = !(isBusy || isHeld || isTooEarly)
    isTooEarly = false // this press is over, and the next may have no beginning, such as a screen reader's
    if (!counts) return
    isBusy = true
    update()
    say('')
    try {
      await work()
    } catch (error) {
      say(error.message)
    }
    isBusy = false
    update()
  }}, label)
  update()
  return element
}

const LOOK = 1000
/** Also letters that look like a space. */
const BLANKS = /[\s\u115f\u1160\u2800\u3164\uffa0]+/g
let look = () => {}
for (const change of ['focus', 'blur', 'resize']) addEventListener(change, () => look())
/** What a button does and the button, which waits until all of that has been in view for a second, in the window that
 *  has the focus. A tap before that brings it into view. `warnings`: the longest first, of which it shows the first
 *  that fits. Without the button where none does. */
const seenFirst = (action, title, warnings) => {
  const tooSmall = make('p', {}, 'This window is too small to show what you’d merge. Please make it larger, or its text smaller.')
  const warning = make('p', {className: 'warning', hidden: !warnings.length})
  const why = make('p', {id: 'why', hidden: true}, 'It works once all of this has been in view for a second.')
  const all = make('div', {className: 'act', onclick: () => isInView || all.scrollIntoView({block: 'nearest'})}, title, warning, action, tooSmall, why)
  let [isInView, wait] = [false, 0]
  const hold = isHeld => {
    action.hold(isHeld)
    if (isHeld) action.setAttribute('aria-describedby', why.id)
    else action.removeAttribute('aria-describedby')
  }
  look = () => {
    clearTimeout(wait)
    hold(true)
    ;[action.hidden, tooSmall.hidden] = [false, true]
    const fits = words => {
      warning.textContent = words
      return all.offsetHeight <= innerHeight
    }
    if (!(warnings.length ? warnings : ['']).some(fits)) [action.hidden, tooSmall.hidden] = [true, false]
    else if (isInView) wait = setTimeout(() => hold(!document.hasFocus()), LOOK)
  }
  // Almost, because a part of a pixel can be missing.
  new IntersectionObserver(entries => {
    isInView = entries.at(-1).intersectionRatio > .98
    look()
  }, {threshold: .98}).observe(all)
  look()
  return make('section', {}, all)
}

const plural = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`

const SECRETS = 'Such a file can get at the secrets that achat is deployed with.'
/** What has to be in view at the button, the longest first: with all names, or for some only how many there are. */
const warningsFor = (parts, workflows) => {
  if (!workflows.length && !parts.length) return []
  const listed = (names, words, word) => [words, `${plural(names.length, word)}, listed at the top`]
  const [all, few] = listed(parts, parts.join('; '), 'sensitive part').map(what => `Look closely: it changes ${what}.`)
  if (!workflows.length) return [all, few]
  const [named, counted] = listed(workflows, workflows.join(', '), 'file').map(which => `Careful: this changes what GitHub runs (${which}). ${SECRETS}`)
  return [`${named} ${all}`, `${named} ${few}`, `${counted} ${few}`, `Careful: this changes what GitHub runs, which can get at the secrets for deploying. See the top.`]
}

const showPull = async number => {
  let [seen, openedAt, isStaying, watching] = [null, 0, false, 0]
  // Also when the page is opened again, from the chat or after reading on GitHub. Code in achat can open it too, and so
  // use this up. That's why the page also says how old the change is.
  const [note, isNews] = [`read-${number}`, version => version !== undefined && ![null, version].includes(localStorage.getItem(`read-${number}`))]
  /** All that there is to read. How far its checks are isn't. */
  const readable = ({state, change}) => JSON.stringify([state, change && {...change, isRunning: null, isApproved: null}])
  const isShown = view => seen !== null && readable(view) === readable(seen.view)
  /** What to say where the button was, when it's no longer as in `read`. */
  const changed = read => {
    const {state, change} = seen.view
    if (state !== 'merged') return state === 'open' ? CHANGED : CLOSED
    return change && read.change && change.version !== read.change.version ? MERGED_OTHER : MERGED
  }
  const load = async () => {
    const {challenge, ...view} = await call('open', {pull: number})
    openedAt = Date.now()
    const isNew = JSON.stringify(view) !== JSON.stringify(seen?.view)
    if (!seen && isNews(view.change?.version)) say(view.state === 'open' ? CHANGED : MERGED_OTHER)
    seen = {view, challenge}
    if (view.change) localStorage.setItem(note, view.change.version)
    if (isNew) draw(view)
    // It was approved before this page was opened, or in another one.
    clearTimeout(watching)
    if (view.isGoing) watching = setTimeout(watch, 2 * SECOND)
  }
  const watch = async () => {
    if (isStaying) return
    try {
      await load()
      if (!seen.view.isGoing) say(seen.view.state === 'merged' || seen.view.change?.isApproved ? done(seen.view) : 'It isn’t merged. The chat says why.')
    } catch {
      watching = setTimeout(watch, 5 * SECOND)
    }
  }
  const merge = async () => {
    // Compared with this after each wait, because the page can load anew by itself at the same time.
    const {view: read} = seen
    // What there is to sign lasts five minutes. If the change is still the same, there's nothing new to read.
    if (Date.now() - openedAt > 4 * MINUTE) await load()
    if (!isShown(read)) return say(changed(read))
    const {challenge} = seen
    isStaying = true
    const [problem, isKnown] = await approve(challenge).catch(error => [error.message, false])
    isStaying = false
    await load().catch(() => {})
    if (problem === null) return say(done(seen.view))
    if (isShown(read)) say(problem)
    // It was merged some other way, so there's nothing to try again.
    else say(problem === NO_ANSWER && seen.view.state === 'merged' ? changed(read) : `${problem} ${changed(read)}`)
    // Otherwise the chat says it, too.
    if (isKnown && document.visibilityState === 'visible') await call('how', {challenge, isRead: true}).catch(() => {})
  }
  const done = ({state, change}) => (state === 'merged' ? 'Merged. The chat shows when it’s live.' : change?.isApproved ? 'Approved.' : 'It isn’t merged yet. The chat says what comes of it.')
  const draw = ({state, change, isGoing}) => {
    // Up to the commit that gets merged, whatever is pushed meanwhile.
    const link = make('a', {href: `${GITHUB}${number}/files${change ? `/${change.commit}` : ''}`, rel: 'noreferrer', target: '_blank'}, 'Read all of it on GitHub')
    if (!change) return show(make('h1', {}, `#${number}`), make('p', {}, {
      merged: MERGED, closed: CLOSED, open: 'There’s nothing to merge here now: its checks haven’t passed, or it doesn’t fit with other changes made since.',
    }[state]), link)
    const {title, what, notTested, hasMore, files, parts, workflows = [], review, problem, since, isRunning, isApproved} = change
    const isOpen = state === 'open'
    const count = key => files.reduce((sum, file) => sum + file[key], 0)
    show(
      make('h1', {}, `#${number}: ${title}`),
      isOpen ? null : make('p', {}, make('strong', {}, MERGED)),
      make('p', {}, `Its code last changed on ${new Date(since).toLocaleString([], {dateStyle: 'medium', timeStyle: 'short'})}.`),
      workflows.length ? make('section', {className: 'warning'}, make('h2', {}, isOpen ? 'Careful: this changes what GitHub runs' : 'It changed what GitHub runs'), ...workflows.map(path => make('p', {}, path)),
        isOpen ? make('p', {}, `${SECRETS} It also decides what is checked, so that its checks passed says less. Merge it only if you’ve read these files on GitHub. If that’s hard on a phone, leave it for the computer.`) : null) : null,
      parts.length ? make('section', {className: 'warning'}, make('h2', {}, isOpen ? 'Look closely: it changes' : 'It changed'), ...parts.map(part => make('p', {}, part))) : null,
      make('section', {}, make('h2', {}, 'What changed, in its own words'), make('p', {}, what)),
      make('section', {}, make('h2', {}, 'Not tested'), make('p', {}, notTested)),
      hasMore ? make('p', {}, make('a', {href: `${GITHUB}${number}`, rel: 'noreferrer', target: '_blank'}, 'Its description says more than this')) : null,
      make('details', {open: files.length <= 12}, make('summary', {}, `${plural(files.length, 'file')}, +${count('added')} −${count('removed')} lines`),
        make('ul', {}, ...files.map(({path, added, removed}) => make('li', {}, `${path}  +${added} −${removed}`)))),
      link,
      review ? make('p', {}, `Note that ${review}.`) : null,
      isRunning ? make('p', {}, isApproved ? 'You approved this. It merges once its checks have passed, and the chat says so. To stop that, write something in its thread.' : 'Its checks are still running.') : null,
      isGoing ? make('p', {}, `You approved this, and it’s being merged. ${MAY_CLOSE}`) : null,
      problem ? make('p', {}, problem) : isApproved || isGoing || !isOpen ? null : seenFirst(button(isRunning ? `Merge #${number} once they pass` : `Merge #${number}`, merge),
        // As it is at the top, but without gaps that could push the words out of sight.
        make('h2', {}, `#${number}: ${title.replace(BLANKS, ' ')}`),
        warningsFor(parts, workflows)),
    )
  }
  await load()
  // It may have been in the background for a day.
  document.addEventListener('visibilitychange', () => {
    const {view: read} = seen
    if (document.visibilityState === 'visible' && Date.now() - openedAt > MINUTE) load().then(() => isShown(read) || say(changed(read)), () => {})
  })
}

const showDevices = () => {
  const ask = button('Show them', async () => draw(await sign((await call('open', {devices: true})).challenge)))
  const draw = ({devices, invite}) => {
    if (!devices.length) return show(make('h1', {}, 'Devices that may merge'), make('p', {}, 'This one no longer may.'))
    // What there is to sign lasts five minutes.
    const shownAt = Date.now()
    const signInTime = async challenge => {
      if (Date.now() - shownAt < 4 * MINUTE) return sign(challenge)
      showDevices()
      throw new Error('This was open for too long. Please show them again.')
    }
    const add = button('Let another device in', async () => {
      const {link} = await signInTime(invite)
      const copy = button('Copy the link', async () => {
        await navigator.clipboard.writeText(link)
        say('Copied.')
      })
      add.replaceWith(make('section', {}, make('p', {}, 'Open this on the other device within ten minutes. It works once, and whoever has it can let themselves in.'), make('p', {}, link), copy))
    })
    show(make('h1', {}, 'Devices that may merge'), make('ul', {className: 'devices'}, ...devices.map(({name, at, isThis, remove}) =>
      make('li', {}, `${name}${isThis ? ', the one you just used' : ''}, since ${new Date(at).toLocaleDateString()}`, button('Remove', async () => {
        if (confirm(`Remove ${name}? It can’t merge any more then.`)) draw(await signInTime(remove))
      })))), add)
  }
  show(make('h1', {}, 'Devices that may merge'), make('p', {}, 'Use your passkey to see them.'), ask)
}

const showAdd = async code => {
  let {challenge} = await call('open', {code})
  const add = async () => {
    const {id, response} = await navigator.credentials.create({publicKey: {
      challenge: fromBase64Url(challenge), rp: {id: location.hostname, name: 'Merge into achat'},
      // Always the same, so that a device has one of them and not a row of old ones.
      user: {id: new TextEncoder().encode('owner'), name: 'Merge into achat', displayName: 'Merge into achat'},
      pubKeyCredParams: [{type: 'public-key', alg: -7}], authenticatorSelection: {residentKey: 'required', userVerification: 'required'}, attestation: 'none',
    }}).catch(cancelled('this device can’t make a passkey'))
    try {
      await call('add', {code, answer: {id, clientData: toBase64Url(response.clientDataJSON), authenticatorData: toBase64Url(response.getAuthenticatorData())}})
    } catch (error) {
      challenge = (await call('open', {code})).challenge
      throw error
    }
    show(make('h1', {}, 'This device can merge now'), make('p', {}, 'So can your others that share its passkeys, as Google’s Password Manager and iCloud do. The chat says that it was added.'))
  }
  show(make('h1', {}, 'Let this device merge'), make('p', {}, 'It makes a passkey. From then on, your fingerprint, face or code here can merge changes into achat.'), button('Make a passkey', add))
}

const place = location.pathname.split('/').at(-1)
const code = location.hash.slice(1)
// So that it's neither in the history nor in a screenshot.
if (code) history.replaceState(null, '', location.pathname)
document.querySelector('#devices').hidden = place === 'devices'
// It was opened on top of achat, or beside it. A browser may refuse, such as when it has been to another page here.
document.querySelector('#close').addEventListener('click', ({target}) => {
  close()
  setTimeout(() => target.replaceWith('It can’t close itself here. Please close it yourself: achat is where you left it.'), 1000)
})
const open = /^\d+$/.test(place) ? () => showPull(Number(place)) : place === 'add' ? () => showAdd(code) : showDevices
Promise.resolve().then(open).catch(error => say(error.message))
