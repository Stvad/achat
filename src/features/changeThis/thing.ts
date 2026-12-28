import type {Subjects} from '@/app/extensionPoints'
import {roomHref} from '@/app/route'

/** What was pressed last, except in a menu: that's what the menu is about. */
let pressed: Element | null = null
const NOTED = ['pointerdown', 'contextmenu', 'keydown'] as const
export const notePresses = () => {
  // With a key, a menu is opened for something else than what was pressed before.
  const note = ({type, target}: Event) => { if (target instanceof Element && !target.closest('dialog')) pressed = type === 'keydown' ? null : target }
  NOTED.forEach(name => addEventListener(name, note, true))
  return () => {
    NOTED.forEach(name => removeEventListener(name, note, true))
    pressed = null
  }
}

/** The very part of it that was held or right-clicked, such as a quote. A button in there opens the menu for the whole. */
const partOf = (whole: Element): Element => {
  if (!pressed || !whole.contains(pressed)) return whole
  const button = pressed.closest('a, button')
  const isButtonInIt = !!button && button !== whole && whole.contains(button) && !button.hasAttribute('data-hold')
  return isButtonInIt ? whole : pressed
}

/** What a menu is about, on the screen. */
export const thing = {
  message: ({message}: Pick<Subjects['message'], 'message'>): Element => {
    // It can be there twice: in the conversation, and in a thread beside that.
    const rows = [...document.querySelectorAll(`.message[data-id="${CSS.escape(message.id)}"]`)]
    const row = rows.find(each => each.querySelector('dialog[open]')) ?? rows[0]
    return row ? partOf(row) : document.body
  },
  room: ({room}: Pick<Subjects['room'], 'room'>): Element => {
    const row = document.querySelector(`.rooms a[href="${roomHref(room.id)}"]`)
    return row ? partOf(row) : document.body
  },
  /** Their rows all have the same names, so it doesn't matter whose it is. */
  person: (): Element => {
    const row = document.querySelector('.person-page') ?? pressed?.closest('.person-row') ?? document.querySelector('button.person-row')
    return row ? partOf(row) : document.body
  },
}
