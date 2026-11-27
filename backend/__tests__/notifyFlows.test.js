// The asker hears the answer: reassigned tasks, pickup answers (once), and
// event invitation answers.
jest.mock('../src/config/db', () => ({ query: jest.fn() }));
jest.mock('../src/utils/notifyUser', () => jest.fn());
jest.mock('../src/utils/sseClients', () => ({ broadcast: jest.fn(), sendToUser: jest.fn() }));
jest.mock('../src/utils/access', () => ({ sharesFamily: jest.fn().mockResolvedValue(true) }));
const pool = require('../src/config/db');
const notifyUser = require('../src/utils/notifyUser');
const updateTask = require('../src/controllers/tasks/updateTask');
const { respondToPickup } = require('../src/controllers/events/respondToPickup');
const respondToEventInvitation = require('../src/controllers/events/respondToEventInvitation');

const res = () => { const r = {}; r.status = jest.fn(() => r); r.json = jest.fn(() => r); return r; };
beforeEach(() => jest.clearAllMocks());

test('task given to someone else → they get "New task assigned"', async () => {
  pool.query
    .mockResolvedValueOnce({ rowCount: 1, rows: [{ id: 7, created_by: 1, event_id: null, assigned_to: 1 }] })
    .mockResolvedValueOnce({ rows: [{ id: 7, assigned_to: 2, status: 'pending', title: 'Bread' }] })
    .mockResolvedValueOnce({ rows: [{ first_name: 'Sarah', last_name: null }] })
    .mockResolvedValueOnce({ rowCount: 0, rows: [] });
  const r = res();
  await updateTask({ user: { id: 1 }, params: { taskId: '7' }, body: { assigned_to: 2 } }, r);
  expect(r.status).toHaveBeenCalledWith(200);
  expect(notifyUser).toHaveBeenCalledWith(2, 'task_assigned', 'New task assigned', 'Sarah: Bread', { taskId: 7 });
});

test('task edited without changing the assignee → nobody notified', async () => {
  pool.query
    .mockResolvedValueOnce({ rowCount: 1, rows: [{ id: 7, created_by: 1, event_id: null, assigned_to: 2 }] })
    .mockResolvedValueOnce({ rows: [{ id: 7, assigned_to: 2, status: 'pending', title: 'Bread 2' }] })
    .mockResolvedValueOnce({ rowCount: 0, rows: [] });
  await updateTask({ user: { id: 1 }, params: { taskId: '7' }, body: { title: 'Bread 2' } }, res());
  expect(notifyUser).not.toHaveBeenCalled();
});

test('pickup: "I\'ll go" tells the parents with the event, double tap answers 409 without a 2nd notification', async () => {
  const pickupRow = { rows: [{ id: 5, status: 'asked', child_id: 9, revoked_at: null, expires_at: null, person_user_id: 3 }] };
  pool.query
    .mockResolvedValueOnce(pickupRow)
    .mockResolvedValueOnce({ rowCount: 1 })   // status update
    .mockResolvedValueOnce({ rows: [{ person_name: 'John', child_name: 'Mia', direction: 'pickup', event_id: 44 }] })
    .mockResolvedValueOnce({ rows: [{ id: 1 }, { id: 2 }] });
  const r = res();
  await respondToPickup({ user: { id: 3 }, params: { id: '5' }, body: { action: 'accept' } }, r);
  expect(r.status).toHaveBeenCalledWith(200);
  expect(notifyUser).toHaveBeenCalledTimes(2);
  expect(notifyUser.mock.calls[0][4]).toEqual({ pickupId: 5, eventId: 44 });
  const managersSql = pool.query.mock.calls[3][0];
  expect(managersSql).toMatch(/managed_by FROM users WHERE id = pk.child_id/);
  expect(pool.query.mock.calls[1][0]).toMatch(/AND status = \$3/);

  notifyUser.mockClear();
  pool.query.mockResolvedValueOnce(pickupRow).mockResolvedValueOnce({ rowCount: 0 });
  const r2 = res();
  await respondToPickup({ user: { id: 3 }, params: { id: '5' }, body: { action: 'accept' } }, r2);
  expect(r2.status).toHaveBeenCalledWith(409);
  expect(notifyUser).not.toHaveBeenCalled();
});

test('event invitation declined → organiser and creator told, never the answerer', async () => {
  pool.query
    .mockResolvedValueOnce({ rows: [{ id: 1 }] })
    .mockResolvedValueOnce({ rowCount: 1 })
    .mockResolvedValueOnce({ rows: [{ title: 'Dinner', organiser: 1, created_by: 1, first_name: 'John', last_name: '' }] });
  const r = res();
  await respondToEventInvitation({ user: { id: 3 }, params: { id: '12' }, body: { response: 'denied' } }, r);
  expect(r.status).toHaveBeenCalledWith(200);
  expect(notifyUser).toHaveBeenCalledTimes(1);
  expect(notifyUser).toHaveBeenCalledWith(1, 'event_declined', 'Invitation declined', "John can't come to: Dinner", { eventId: 12 });
});
