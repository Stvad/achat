import {vi} from 'vitest'
import {EngineError, type Engine} from '@/engine/engine'
import type {EditNews} from '@/engine/editWatch'
import type {ReceiptNews} from '@/engine/receiptWatch'
import type {DeliveryNews, UploadNews} from '@/engine/uploads'
import type {CoreEvent, TimelineItemView} from '@/engine/generated/protocol'

/** A text message as the engine reports it. */
export const item = (id: string, over: object = {}) => ({
  id, row: 'message', event_id: `$${id}`, transaction_id: null, sender: '@b:x', sender_name: 'Bea', sender_name_ambiguous: false, is_own: false, timestamp: 5, reactions: [], shield: null, send_state: null, read_by: [],
  in_reply_to: null, thread_root: null, thread_summary: null, mention: 'none', bundled_link_previews: [], link_previews_removed: null,
  content: {kind: 'message', msgtype: 'text', body: id, html: id, edited: false}, ...over,
}) as unknown as TimelineItemView

/** How the engine passes on a refusal. Without an `errcode` it isn't from the Matrix server, but from a firewall, say. */
export const refusal = (status: 403 | 404 | 502, errcode: string | null = {403: 'M_FORBIDDEN', 404: 'M_NOT_FOUND', 502: 'M_UNKNOWN'}[status]) =>
  new EngineError('request', JSON.stringify({code: {403: 'denied', 404: 'not_found', 502: 'unavailable'}[status], report: {frames: [], http: {status, errcode, message: null, body: null, url: null}}}))

export const tooOften = (ms: number) => new EngineError('request', JSON.stringify({code: 'rate_limited', retry_after_ms: ms}))
export const offline = () => new EngineError('request', JSON.stringify({code: 'unavailable', report: {frames: [], http: {status: null, errcode: null}}}))

/** An engine that answers the calls given here, such as `{timeline: {subscribe: async () => …}}`, and can be made to emit events. */
export const fakeEngine = (rpc: Record<string, Record<string, (params: never) => unknown>>) => {
  const listeners = new Set<(event: CoreEvent) => void>()
  const editListeners = new Set<(news: EditNews) => void>()
  const receiptListeners = new Set<(news: readonly ReceiptNews[]) => void>()
  const uploadListeners = new Set<(news: UploadNews | DeliveryNews) => void>()
  const copyListeners = new Set<(type: string) => void>()
  const engine = {
    rpc: {
      notifications: {inbox: async () => ({items: [], has_more: false})},
      encryption: {status: () => new Promise(() => {})}, // still finding out
      room_state: {accountData: async () => null},
      widgets: {setWidgetFeed: async () => null},
      ...rpc,
      messages: {mediaConfig: async () => ({upload_size: null}), ...rpc.messages},
      members: {permissions: async () => ({can_redact_others: false}), ...rpc.members},
      timeline: {events: async () => [], ...rpc.timeline},
    },
    onEvent: vi.fn((listener: (event: CoreEvent) => void) => {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    }),
    onRoomsAnswered: vi.fn(() => () => {}),
    onEditNews: (listener: (news: EditNews) => void) => {
      editListeners.add(listener)
      return () => void editListeners.delete(listener)
    },
    onReceipts: (listener: (news: readonly ReceiptNews[]) => void) => {
      receiptListeners.add(listener)
      return () => void receiptListeners.delete(listener)
    },
    onCopy: (listener: (type: string) => void) => {
      copyListeners.add(listener)
      return () => void copyListeners.delete(listener)
    },
    onUpload: (listener: (news: UploadNews | DeliveryNews) => void) => {
      uploadListeners.add(listener)
      return () => void uploadListeners.delete(listener)
    },
  } as unknown as Engine
  const tellOfUpload = (news: UploadNews | DeliveryNews) => uploadListeners.forEach(listener => listener(news))
  const tellOfEdit = (news: EditNews) => editListeners.forEach(listener => listener(news))
  const tellOfReceipts = (news: readonly ReceiptNews[]) => receiptListeners.forEach(listener => listener(news))
  const tellOfCopy = (type: string) => copyListeners.forEach(listener => listener(type))
  return {engine, tellOfCopy, tellOfReceipts, tellOfEdit, tellOfUpload, emit: (event: object) => listeners.forEach(listener => listener(event as CoreEvent)), listeners}
}
