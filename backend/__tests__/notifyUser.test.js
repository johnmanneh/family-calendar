// notifyUser: inbox + live ping + push, and the double-tap guard must never
// swallow a different notification.
jest.mock('../src/config/db', () => ({ query: jest.fn() }));
jest.mock('../src/utils/insertNotification', () => jest.fn());
jest.mock('../src/utils/sendPush', () => jest.fn());
jest.mock('../src/utils/sseClients', () => ({ sendToUser: jest.fn() }));
const pool = require('../src/config/db');
const insertNotification = require('../src/utils/insertNotification');
const sendPush = require('../src/utils/sendPush');
const { sendToUser } = require('../src/utils/sseClients');
const notifyUser = require('../src/utils/notifyUser');

beforeEach(() => jest.clearAllMocks());

function db({ last = null, token = 'ExponentPushToken[abc]', unread = 3 } = {}) {
  pool.query.mockImplementation(async (sql) => {
    if (/FROM notifications\s+WHERE user_id = \$1 AND data/.test(sql)) return { rows: last ? [last] : [] };
    if (/SELECT push_token/.test(sql)) return { rows: [{ push_token: token }] };
    if (/COUNT\(\*\)/.test(sql)) return { rows: [{ n: unread }] };
    return { rows: [] };
  });
}

test('inbox row + live ping + push with badge', async () => {
  db();
  await notifyUser(2, 'task_accepted', 'Task accepted', 'John accepted: Bread', { taskId: 9 });
  expect(insertNotification).toHaveBeenCalledWith(2, 'task_accepted', 'Task accepted', 'John accepted: Bread', { taskId: 9 });
  expect(sendToUser).toHaveBeenCalledWith(2, 'notification', { type: 'task_accepted', taskId: 9 });
  expect(sendPush).toHaveBeenCalledWith('ExponentPushToken[abc]', 'Task accepted', 'John accepted: Bread',
    { type: 'task_accepted', taskId: 9 }, { badge: 3 });
});

test('no push token → still inbox + live ping', async () => {
  db({ token: null });
  await notifyUser(2, 'event_declined', 'Invitation declined', "John can't come to: Dinner", { eventId: 4 });
  expect(insertNotification).toHaveBeenCalled();
  expect(sendToUser).toHaveBeenCalled();
  expect(sendPush).not.toHaveBeenCalled();
});

test('the same message about the same thing twice in a row → sent once', async () => {
  db({ last: { type: 'task_accepted', title: 'Task accepted', body: 'John accepted: Bread' } });
  await notifyUser(2, 'task_accepted', 'Task accepted', 'John accepted: Bread', { taskId: 9 });
  expect(insertNotification).not.toHaveBeenCalled();
  expect(sendPush).not.toHaveBeenCalled();
  // looked up by the same data only
  const call = pool.query.mock.calls.find(c => /data = \$2::jsonb/.test(c[0]));
  expect(call[1]).toEqual([2, JSON.stringify({ taskId: 9 })]);
});

test('a different answer about the same thing is not swallowed', async () => {
  db({ last: { type: 'pickup_going', title: 'Pickup confirmed', body: 'x' } });
  await notifyUser(2, 'pickup_needed', 'Pickup needed', 'y', { pickupId: 5 });
  expect(insertNotification).toHaveBeenCalled();
  expect(sendPush).toHaveBeenCalled();
});

test('never throws', async () => {
  pool.query.mockRejectedValue(new Error('db down'));
  jest.spyOn(console, 'error').mockImplementation(() => {});
  await expect(notifyUser(2, 't', 'x')).resolves.toBeUndefined();
  console.error.mockRestore();
});
