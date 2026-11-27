import { notificationRoute } from '../utils/notificationRoute';

test('inbox tap: event → event, task → Pending, family invite → stay', () => {
  expect(notificationRoute('event_reminder', { eventId: '4' })).toEqual(['EventDetails', { eventId: 4 }]);
  expect(notificationRoute('pickup_going', { pickupId: 5, eventId: 44 })).toEqual(['EventDetails', { eventId: 44 }]);
  expect(notificationRoute('task_accepted', { taskId: 9 })).toEqual(['Pending']);
  expect(notificationRoute('counter_accepted', {})).toEqual(['Pending']);
  expect(notificationRoute('family_invite', { inviteId: 1 })).toBeNull();
});

test('push tap: asks open Notifications (answer there), chat opens Chat, unknown → Notifications', () => {
  expect(notificationRoute('task_assigned', { taskId: 9 }, true)).toEqual(['Notifications']);
  expect(notificationRoute('pickup_request', { pickupId: 5, eventId: 4 }, true)).toEqual(['Notifications']);
  expect(notificationRoute('family_invite', { inviteId: 1 }, true)).toEqual(['Notifications']);
  expect(notificationRoute('event_invited', { eventId: 4 }, true)).toEqual(['EventDetails', { eventId: 4 }]);
  expect(notificationRoute('chat', { familyId: 1 }, true)).toEqual(['Chat']);
  expect(notificationRoute('family_invite_accepted', { familyId: 1 }, true)).toEqual(['Notifications']);
  expect(notificationRoute(undefined, null, true)).toEqual(['Notifications']);
});
