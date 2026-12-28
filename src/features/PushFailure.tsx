import {whatWentWrong} from './pushTrouble'
import './PushFailure.css'

/** What went wrong with notifications and what helps, and below it the browser's own words for whoever is asked for help. */
export const PushFailure = ({failure}: {failure: unknown}) => {
  if (!failure) return null
  const {words, raw} = whatWentWrong(failure)
  return (
    <div className="push-failure">
      <p className="error" role="alert">{words}</p>
      {raw && <p className="quiet">If you ask someone for help, show them this: {raw}</p>}
    </div>
  )
}
