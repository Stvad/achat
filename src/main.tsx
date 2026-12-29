import './styles.css' // before the app, so that each part's own stylesheet can add to it
import {createRoot} from 'react-dom/client'
import {App} from '@/app/App'
import {makeRoomForKeyboard} from '@/app/keyboardRoom'
import {tellIfSeen} from '@/app/onScreen'
import {followMatrixLinks, followNotificationTaps} from '@/app/route'
import {parseOAuthCallback} from '@/engine/oauth'

document.getElementById('root')!.dataset.runs = '' // for public/start.js

const callback = parseOAuthCallback(location.hash)
// Take the one-time code out of the address bar and history before anything else runs.
if (callback) history.replaceState({}, '', '/')

followNotificationTaps()
tellIfSeen()
followMatrixLinks()
makeRoomForKeyboard()
if (import.meta.env.PROD && 'serviceWorker' in navigator) void navigator.serviceWorker.register('/sw.js')

// No StrictMode: its double mount would open the encryption store twice.
createRoot(document.getElementById('root')!).render(<App callback={callback} />)
