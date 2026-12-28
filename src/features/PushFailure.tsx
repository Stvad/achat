import {whatWentWrong} from './pushTrouble'
import type {Failure} from './useAttempt'
import './PushFailure.css'

/** What went wrong with notifications and what helps, and below it the browser's own words for whoever is asked for help. */
export const PushFailure = ({failure}: {failure: Failure | null}) => {
  if (!failure) return null
  const {words, steps, careful, raw} = whatWentWrong(failure.thrown)
  return (
    <div className="push-failure">
      <div role="alert">
        <p className="error">{words}</p>
        {steps && <ul>{steps.map(step => <li key={step}>{step}</li>)}</ul>}
        {careful && <p>{careful}</p>}
      </div>
      {raw && <p className="quiet">If you ask someone for help, show them this: {raw}</p>}
    </div>
  )
}
