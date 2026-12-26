import type {ChatApi} from './api'
import type {ChatCore} from './core'
import {toSquarePicture} from './shrink'

export const createOwnProfile = ({engine, engine: {rpc: {account}}}: ChatCore): ChatApi['ownProfile'] => ({
  // `unchanged` leaves a name or picture alone that another app set for one room only.
  rename: async name => {
    const wanted = name.trim()
    if (!wanted) throw new Error('A name can’t be empty.')
    await account.setDisplayName({name: wanted, propagate_to: 'unchanged'})
  },
  setPicture: async picture => {
    await account.setAvatarUrl({url: picture && (await engine.upload(await toSquarePicture(picture))), propagate_to: 'unchanged'})
  },
})
