import type {Message} from './api'

/** For keeping a message on the device. The content of a file has its key, and so has the picture of one that it answers or links to. */
export const withoutKeys = (message: Message): Message => ({...message, content: {}, replyTo: null, linked: []})
