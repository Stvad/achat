import {useState, useSyncExternalStore} from 'react'
import {useChat} from '@/app/context'
import {SettingsSection} from '@/app/SettingsSection'
import {Sheet} from '@/app/Sheet'
import {formatSize} from '../format'
import {shownName} from '../keptFile'
import {isInstalled} from '../pushSubscription'
import {fits, planFor, type VideoSize} from './smaller/plan'
import {readVideoSize, saveVideoSize} from './smaller/setting'
import {inDialog, isBeingMade, stagingOf, type Staged, type StagedVideo} from './staging'

const SIZES: readonly {id: VideoSize; label: string; about: string}[] = [
  {id: '720', label: '720p', about: 'Like HD in WhatsApp. Up to about 20 MB a minute.'},
  {id: '1080', label: '1080p', about: 'Sharper, and twice as large, so it takes twice as long to send.'},
  {id: 'original', label: 'Original', about: 'As your camera made it. The server takes no more than about 100 MB, which can be less than a minute.'},
]

type Video = Staged & {video: StagedVideo}
const hasVideo = (item: Staged): item is Video => item.video !== null
const planOf = ({video: {source, limit}}: Video, size: VideoSize) => planFor(source, size, limit)
/** How large it goes out, in bytes. Null if it can't. */
const expected = (item: Video, size: VideoSize, isChosen: boolean): number | null => {
  const {file, video: {limit, smaller, failed}} = item
  const plan = isChosen ? item.video.plan : planOf(item, size)
  if (plan === 'too long') return null
  if (isChosen && smaller) return smaller.size
  return plan && !(isChosen && failed) ? plan.size : fits(file.size, limit) ? file.size : null
}
const named = (items: readonly Staged[]) => items.map(({file}) => `“${shownName(file)}”`).join(', ')

/** For what's about to be sent: how large its videos go out, and how far that is. */
export const VideoSizes = ({roomId, items, size, disabled}: {roomId: string; items: readonly Staged[]; size: VideoSize; disabled: boolean}) => {
  const staging = stagingOf(useChat())
  const [above, setAbove] = useState<DOMRect | null>(null)
  const videos = items.filter(hasVideo)
  if (!videos.some(item => planOf(item, '1080') || planOf(item, '720'))) return null
  const title = videos.length > 1 ? 'Size of the videos' : 'Size of the video'
  const total = (id: VideoSize) => videos.map(item => expected(item, id, id === size)).reduce<number | null>((sum, one) => (sum === null || one === null ? null : sum + one), 0)
  const words = (id: VideoSize) => {
    const bytes = total(id)
    const isExact = id === 'original' || (id === size && videos.every(({video}) => video.done === null))
    return `${SIZES.find(one => one.id === id)!.label}, ${bytes === null ? 'too large' : `${isExact ? '' : 'about '}${formatSize(bytes)}`}`
  }
  const failed = videos.filter(({video, isStuck}) => video.failed && !isStuck)
  const tooLong = videos.filter(({video}) => video.plan === 'too long')
  const isTooLarge = videos.some(({refused, video}) => refused && video.plan === null)
  return (
    <>
      <button className="staged-option video-size" aria-haspopup="dialog" aria-label={`${title}: ${words(size)}`} disabled={disabled} onClick={({currentTarget}) => setAbove(currentTarget.getBoundingClientRect())}>{words(size)} ▾</button>
      {/* What's typed in there isn't for the caption. */}
      {above && <div onKeyDown={event => event.stopPropagation()}>
        <Sheet label={title} above={above} onClose={() => setAbove(null)}>{close => (
          <ul className="actions">
            {SIZES.map(({id}) => <li key={id}><button aria-pressed={id === size} disabled={disabled || (id !== size && total(id) === null)} onClick={() => {
              staging.setSize(roomId, id)
              close()
            }}>{words(id)}</button></li>)}
          </ul>
        )}</Sheet>
      </div>}
      {isTooLarge && size === 'original' && <p className="quiet">Choose 720p or 1080p, and achat makes it small enough.</p>}
      {tooLong.length > 0 && <p className="quiet">{named(tooLong)} {tooLong.length > 1 ? 'are' : 'is'} too long to be made small enough.</p>}
      {failed.length > 0 && <p className="quiet" role="status">{named(failed)} couldn’t be made smaller on this device{failed.some(({refused}) => !refused) && (failed.length > 1 ? ', so they go as they are' : ', so it goes as it is')}.</p>}
      <Making items={videos} />
    </>
  )
}

/** Only the person can help then. */
export const StuckNote = ({items}: {items: readonly Staged[]}) => {
  const stuck = items.filter(({isStuck}) => isStuck)
  if (!stuck.length) return null
  return <p className="quiet" role="status">Safari can’t make videos smaller any more until you close {isInstalled() ? 'achat' : 'Safari'} completely and open it again.{stuck.every(({refused}) => !refused) && ` Or send ${stuck.length > 1 ? 'them as they are' : 'it as it is'}.`}</p>
}

/** Those that are done count, or the bar would go back with each new one. */
const Making = ({items}: {items: readonly Staged[]}) => {
  const isPart = items.filter(hasVideo).filter(({video}) => video.done !== null || video.smaller)
  if (!isPart.some(isBeingMade)) return null
  return <progress className="making" max={1} value={isPart.reduce((sum, {video: {done}}) => sum + (done ?? 1), 0) / isPart.length} aria-label="Making it smaller" />
}

/** Above the text box, for what goes on after Send was pressed. */
export const Behind = ({roomId}: {roomId: string}) => {
  const staging = stagingOf(useChat())
  const stage = useSyncExternalStore(staging.subscribe, () => staging.of(roomId))
  const {items: all, behind, sending, going, error} = stage
  if (!behind || !all.length || inDialog(stage).length) return null
  // Others can have been added since.
  const items = sending ? all.filter(({id}) => going.includes(id)) : all
  const names = named(items)
  return (
    <aside className="unsent behind">
      <p role="status" className={error ? undefined : 'quiet'}>{!sending ? `${names} ${items.length > 1 ? 'weren’t' : 'wasn’t'} sent${error ? '' : ' yet'}.` : items.some(isBeingMade) ? `Making ${names} smaller, then achat sends ${items.length > 1 ? 'them' : 'it'}. Keep achat open.` : `Sending ${names}…`}</p>
      <Making items={items} />
      <button className="chip" onClick={() => staging.bringBack(roomId)}>Show</button>
    </aside>
  )
}

export const VideoSetting = () => {
  const [size, setSize] = useState(readVideoSize)
  const [unsaved, setUnsaved] = useState(false)
  const choose = (size: VideoSize) => {
    setSize(size)
    setUnsaved(!saveVideoSize(size))
  }
  return (
    <SettingsSection title="Videos you send">
      <fieldset className="notification-choices">
        <legend>Size</legend>
        {SIZES.map(({id, label, about}) => (
          <label key={id}>
            <input type="radio" name="video-size" checked={size === id} onChange={() => choose(id)} />
            <span>{label}<small className="quiet">{about}</small></span>
          </label>
        ))}
      </fieldset>
      {unsaved && <p className="error" role="alert">That couldn’t be saved on this device.</p>}
      <p className="quiet">achat does this before they’re sent. You can choose again for each video. Only for this device.</p>
      <p className="quiet"><small>With <a href="https://github.com/Vanilagy/mediabunny" target="_blank" rel="noreferrer noopener">Mediabunny</a> (<a href="/licenses/mediabunny.txt" target="_blank">licence</a>).</small></p>
    </SettingsSection>
  )
}
