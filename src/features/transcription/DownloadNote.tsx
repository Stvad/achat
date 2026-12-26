import {useEffect, useState} from 'react'

const DOWNLOAD_MB = 405

/** What someone should know before downloading the model. A browser that's short of space clears
 *  everything a site has stored at once, and here that includes the encryption keys. */
export const DownloadNote = () => {
  const [safe, setSafe] = useState(true)
  useEffect(() => void navigator.storage?.persisted?.().then(setSafe, () => {}), [])
  return (
    <>
      This needs a download of {DOWNLOAD_MB} MB, once.
      {!safe && <b> This browser may delete all of achat’s data, your keys included, if the disk gets full. Installing achat as an app usually prevents that.</b>}
    </>
  )
}
