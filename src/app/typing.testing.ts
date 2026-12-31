/** As a person does it, so that React hears of it. For inside `act`. */
export const typeInto = (box: HTMLInputElement | HTMLTextAreaElement, text: string) => {
  Object.getOwnPropertyDescriptor((box instanceof HTMLTextAreaElement ? HTMLTextAreaElement : HTMLInputElement).prototype, 'value')!.set!.call(box, text)
  box.dispatchEvent(new Event('input', {bubbles: true}))
}
