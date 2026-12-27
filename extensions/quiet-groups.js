/**
 * @name Quiet groups
 * @description Notifications about groups make no sound and don't show what was said. Those of a chat with one person stay as they are.
 */

export default ({notificationLooksFacet}) => notificationLooksFacet.of({
  id: 'quiet-groups',
  look: room => (room.direct ? null : {silent: true, show: 'name'}),
})
