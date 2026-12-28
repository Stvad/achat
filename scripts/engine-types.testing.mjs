// `protocol.ts` as Sable's generator writes it: only the parts that our patch of it touches, and what's around them.

/** An event, what it's described as, and its fields. Only one with a description begins a new line. */
export const event = (type, fields = {}, about = null) => ({type, fields, about})

const eventsOf = events => {
  const all = [...new Set(events.flatMap(({fields}) => Object.keys(fields)))].sort()
  return events.map(({type, fields, about}, i) => {
    const never = all.filter(name => !(name in fields)).map(name => `${name}?: never`).join('; ')
    const own = [`type: "${type}"`, ...Object.entries(fields).map(([name, is]) => `${name}: ${is}`)].join('; ')
    return `${about ? `${i ? '\n' : ''}${about}\n` : i ? ' ' : ''}({ ${own} })${never && ` & { ${never} }`}`
  }).join(' |')
}

/** `reaction`: lines at the end of what sending a reaction takes. */
export const protocolOf = (events, reaction = '') => `export type ConversationLine = {
	text: string,
};

/**  Pushed, unsolicited. Never a reply to a command. */
export type CoreEvent =
${eventsOf(events)};

export type EmoteCell = ({ emoji: string }) & { image?: never } | ({ image: PackImageView }) & { emoji?: never };

export type Rpc = {
    sendReaction: (params: {
	room_id: string,
	shortcode?: string | null,
	thread_root?: string | null,
	subscription?: SubscriptionId | null,
${reaction} }) => Promise<null>;
    sendLocation: (params: {
	room_id: string,
 }) => Promise<null>;
};
`

// ——— Sable's move from a4f3463c42 to a35a2d28dc, on 28 December 2026 ———

/** The other events have these, and it's only their names that count here. */
const others = names => event('others', Object.fromEntries(names.split(' ').map(name => [name, 'string'])), '/**  All others. */')
export const BEFORE = [
  others('account_id avatar_url backend_id backends changes context coverage current device_id devices diffs display_name download emoji event_type expires_at_ms fatal flow_id grant has_video hidden identity key key_index loading locked log_id member members name notification notification_event_id own presence progress publisher_id purpose reached_start reason report revision ring room_name root_id rules sections sender sender_name session session_id sharing signal sound source stage state status status_message subscription timestamp total uploads user_ids'),
  event('tasks_changed', {tasks: 'TaskView[]'}, '/**  Every listed task of this session, replaced whole on change. */'),
  event('oauth_metadata', {metadata: 'OAuthMetadataView | null'}, '/**  Fetched once per session start. `None` when the homeserver has no OAuth. */'),
  event('personas_changed'),
  event('space_sidebar_changed', {items: 'SidebarItemView[]'}),
  event('room_widgets_changed', {room_id: 'string'}, '/**  A calendar entry, an answer or a redaction arrived in a calendar room. */'),
  event('widget_to_device', {event: 'unknown', encrypted: 'boolean'}),
  event('presence', {user_id: 'string', last_active_ago: 'number | null'}, '/**  A member event of any kind arrived: join, leave, kick, ban, invite or a profile change. */'),
]
export const SHARES = event('live_locations_view', {subscription: 'SubscriptionId', shares: 'LiveLocationView[]'}, '/**  Every location currently shared live in the room the subscription opened on. */')
export const OURS = event('sending_held_back', {room_id: 'string', user_ids: 'string[]'}, `/**
 *  Nothing more is sent in this room for now, because of these people: they
 *  were verified, and have another identity now. Comes again with each try.
 */`)
export const OUR_REACTION = `	/**
	 *  Fields of the app's own for the reaction's content. They can't replace any other. Like the
	 *  reaction itself, they aren't encrypted: the server and everyone in the room can read them.
	 */
	extra?: unknown | null,
`
/** With ours, where our Rust code has it. */
export const withOurs = events => events.toSpliced(events.findIndex(({type}) => type === 'personas_changed') + 1, 0, OURS)
