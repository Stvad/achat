// What a passkey approved is worked on from a note in the database, which is made in the same step as that its signature
// is used. So it goes on when the page is closed, and the look of every minute picks up what was left when a call was cut off.
import type {Approved, Door, Order} from './door'
import {connectStore, type Row} from './store'

const GAVE_UP = 'Something that I need, such as GitHub, didn’t answer for five minutes, so I’ve stopped trying. Please approve it once more. If GitHub has merged it after all, it gets a 🔀.'

const approvedIn = ({approved}: Row) => JSON.parse(approved!) as Approved

export const connectOrders = ({db, main, now}: Pick<Door, 'db' | 'main' | 'now'>) => {
  const store = connectStore(db)
  const orderOf = (row: Row, isLate: boolean): Order => ({
    once: row.once, isLate, noted: row.after_id !== null && row.asked_in !== null ? {after: row.after_id, asked: row.asked_in} : null,
    note: noted => store.note(row, noted), counts: () => store.holds(row),
  })
  /** Safe to repeat. Never throws: what fails is tried again the next minute. */
  const work = async (row: Row, isLate: boolean): Promise<void> => {
    const began = Date.now()
    try {
      const by = await store.device(row.passkey!)
      const why = await main.merge(approvedIn(row), by && {id: by.id, name: by.name}, orderOf(row, isLate))
      await store.end(row, why, now + Date.now() - began)
    } catch (error) {
      console.error('Couldn’t merge what was approved yet', error)
      await store.release(row).catch(() => {}) // then it's free after a minute
    }
  }
  /** Says in the chat what the owner has to hear of. */
  const tell = async (row: Row): Promise<void> => {
    const {once, approved, words} = row
    await (approved ? main.refused(approvedIn(row), once, words!) : main.tell(`removed-${once}`, words!))
    await store.heard(once, now)
  }
  const tellSoon = (row: Row) => tell(row).catch(error => console.error('Couldn’t tell the owner yet', error))
  return {
    work, orderOf,
    /** Now, or in a minute if the chat doesn't answer. */
    tellSoon,
    workOnLeft: async (): Promise<boolean> => {
      await store.giveUp(GAVE_UP, now)
      // At once, so that a chat that hangs can't hold up an approval for longer than it's taken for.
      await Promise.all((await store.untoldRemovals(now)).map(tellSoon))
      const row = await store.takeLeft(now)
      if (row) await work(row, true)
      else for (const one of await store.untold(now)) await tellSoon(one) // that can wait a minute, and take long
      return row !== null
    },
  }
}
