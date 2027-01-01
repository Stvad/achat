// Where things are in the window, which Playwright doesn't say: it scrolls to what it's told to press.
export const boxOf = async locator => {
  const {x, y, width, height} = await locator.boundingBox()
  return {top: y, bottom: y + height, middle: [x + width / 2, y + height / 2]}
}

/** Whether all of it is in the window, with nothing over its middle. */
export const lies = where => where.evaluate(element => {
  const {top, bottom, left, right} = element.getBoundingClientRect()
  return top >= 0 && bottom <= innerHeight && element.contains(document.elementFromPoint((left + right) / 2, (top + bottom) / 2))
})
