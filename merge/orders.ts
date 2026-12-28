// What a passkey approved is worked on from a note in the database, which is made in the same step as that its signature
// is used. So it goes on when the page is closed, and the look of every minute picks up what was left when a call was cut off.
import type {Approved, By, Door, Order} from './door'
import {connectStore, type Row} from './store'

const GAVE_UP = 'Something that I need, such as GitHub, didn’t answer for five minutes, so I’ve stopped trying. If GitHub has merged it after all, it gets a 🔀. If not, please approve it once more.'

export const connectOrders = ({db, main, now}: Pick<Door, 'db' | 'main' | 'now'>) => {
  const store = connectStore(db)
  const orderOf = (row: Row, isLate: boolean): Order => ({
    once: row.once, isLate, after: row.after_id, noteAfter: id => store.noteAfter(row, id), counts: () => store.holds(row),
  })
  /** Safe to repeat. Never throws: what fails is tried again the next minute. */
  const work = async (row: Row, by: By | null, isLate: boolean): Promise<void> => {
    const began = Date.now()
    try {
      const why = await main.merge(JSON.parse(row.approved!) as Approved, by && {id: by.id, name: by.name}, orderOf(row, isLate))
      await store.end(row, why, now + Date.now() - began)
    } catch (error) {
      console.error('Couldn’t merge what was approved yet', error)
      await store.release(row).catch(() => {}) // then it's free after a minute
    }
  }
  /** Says in the chat what the owner has to hear of. */
  const tell = async ({once, approved, words}: Row): Promise<void> => {
    await (approved ? main.refused((JSON.parse(approved) as Approved).pull, once, words!) : main.tell(`removed-${once}`, words!))
    await store.heard(once, now)
  }
  const tellSoon = (row: Row) => tell(row).catch(error => console.error('Couldn’t tell the owner yet', error))
  return {
    work, orderOf,
    /** Now, or in a minute if the chat doesn't answer. */
    tellSoon,
    workOnLeft: async (): Promise<boolean> => {
      await store.giveUp(GAVE_UP, now)
      for (const row of await store.untold(now)) await tellSoon(row)
      const row = await store.takeLeft(now)
      if (row) await work(row, await store.device(row.passkey!), true)
      return row !== null
    },
  }
}
