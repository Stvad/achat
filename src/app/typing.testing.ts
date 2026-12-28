/** As a person does it, so that React hears of it. For inside `act`. */
export const typeInto = (box: HTMLInputElement, text: string) => {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(box, text)
  box.dispatchEvent(new Event('input', {bubbles: true}))
}
