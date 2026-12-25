import {createRoot} from 'react-dom/client'
import {App} from '@/app/App'
import {followNotificationTaps} from '@/app/route'
import {parseOAuthCallback} from '@/engine/oauth'
import './styles.css'

const callback = parseOAuthCallback(location.hash)
// Take the one-time code out of the address bar and history before anything else runs.
if (callback) history.replaceState(null, '', '/')

followNotificationTaps()
if (import.meta.env.PROD && 'serviceWorker' in navigator) void navigator.serviceWorker.register('/sw.js')

// No StrictMode: its double mount would open the encryption store twice.
createRoot(document.getElementById('root')!).render(<App callback={callback} />)
