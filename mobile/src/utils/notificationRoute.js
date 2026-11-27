/**
 * notificationRoute — where a notification leads when it is tapped.
 * Used for inbox rows (NotificationsScreen) and for phone pushes (App.js).
 *
 * @param {string} type  notification type (task_assigned, event_invited, chat…)
 * @param {object} data  its data ({ eventId?, taskId?, pickupId?, inviteId? })
 * @param {boolean} fromPush  a tapped push: open asks in Notifications, where
 *                            they can be answered straight away
 * @returns {[string, object?] | null}  [screen, params] or null (stay)
 */
const ASKS = ['task_assigned', 'pickup_request', 'family_invite'];

export function notificationRoute(type, data = {}, fromPush = false) {
  const d = data || {};
  if (type === 'chat') return ['Chat'];
  if (fromPush && ASKS.includes(type)) return ['Notifications'];
  if (d.eventId) return ['EventDetails', { eventId: Number(d.eventId) }];
  if (d.taskId || String(type || '').startsWith('task') || type === 'counter_accepted') return ['Pending'];
  return fromPush ? ['Notifications'] : null;
}
