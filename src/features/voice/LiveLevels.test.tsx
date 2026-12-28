import {renderToStaticMarkup} from 'react-dom/server'
import {expect, it} from 'vitest'
import {LiveLevels} from './LiveLevels'

const drawn = (seconds: number) => {
  const svg = renderToStaticMarkup(<LiveLevels levels={Array.from({length: seconds * 10}, () => 0.5)} />)
  return {width: Number(/width="(\d+)"/.exec(svg)?.[1]), bars: svg.match(/M/g)?.length}
}

it('draws enough to fill a wide window, and no more than that in a long recording', () => {
  expect(drawn(2)).toEqual({width: 80, bars: 20})
  expect(drawn(60)).toEqual({width: 2400, bars: 600})
  expect(drawn(3600)).toEqual({width: 4000, bars: 1000})
})

it('goes on moving once there are more than it draws', () => {
  const quiet = Array.from({length: 1200}, () => 0)
  expect(renderToStaticMarkup(<LiveLevels levels={[...quiet, 1]} />)).toMatch(/v26"/)
})
