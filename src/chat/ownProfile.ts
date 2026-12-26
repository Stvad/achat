import type {ChatApi, Person} from './api'
import type {ChatCore} from './core'
import {toPerson} from './people'
import {toSquarePicture} from './shrink'

export const createOwnProfile = ({engine, engine: {rpc: {account}}, userId, changed}: ChatCore): ChatApi['ownProfile'] => {
  let current: Person | null = null
  let saving = {now: false, error: ''}
  const save = async (act: () => Promise<Partial<Person>>) => {
    if (saving.now) throw new Error('The last change is still being saved.')
    saving = {now: true, error: ''}
    void changed()
    try {
      const saved = await act()
      current = current && {...current, ...saved}
      saving = {now: false, error: ''}
    } catch (error) {
      saving = {now: false, error: (error as Error).message}
      throw error
    } finally {
      void changed()
    }
  }
  // With `unchanged` a server leaves alone what another app set for one room only, if it knows how. Synapse doesn't.
  return {
    current: () => current,
    saving: () => saving,
    load: async () => {
      const before = saving
      const found = toPerson(await account.userProfile({user_id: userId}), userId)
      if (current && saving !== before) return // the server may have said it before that change
      current = found
      void changed()
    },
    rename: name => save(async () => {
      const wanted = name.trim()
      if (!wanted) throw new Error('A name can’t be empty.')
      await account.setDisplayName({name: wanted, propagate_to: 'unchanged'})
      return {name: wanted}
    }),
    setPicture: picture => save(async () => {
      const url = picture && (await engine.upload(await toSquarePicture(picture)))
      await account.setAvatarUrl({url, propagate_to: 'unchanged'})
      return {picture: url}
    }),
  }
}
