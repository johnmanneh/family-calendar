jest.mock('../src/config/db', () => ({ query: jest.fn() }));
jest.mock('../src/utils/notifyUser', () => jest.fn());
const { dueOccurrence, startsText } = require('../src/jobs/eventReminders');

const at = s => new Date(s).getTime();

test('one-off: due exactly at start - reminder, not before, not >10 min late', () => {
  const ev = { start_date: '2026-11-27T17:00:00Z', reminder: 30 };
  expect(dueOccurrence(ev, at('2026-11-27T16:29:00Z'))).toBeNull();
  expect(dueOccurrence(ev, at('2026-11-27T16:30:00Z'))?.toISOString()).toBe('2026-11-27T17:00:00.000Z');
  expect(dueOccurrence(ev, at('2026-11-27T16:39:00Z'))).not.toBeNull();   // 9 min late → still sent
  expect(dueOccurrence(ev, at('2026-11-27T16:41:00Z'))).toBeNull();   // 11 min late → dropped
});

test('weekly: reminds this week\'s occurrence, keeps local time across DST', () => {
  // Every Monday 08:00 Zurich, started in summer (06:00 UTC)
  const ev = { start_date: '2026-06-01T06:00:00Z', reminder: 10, recurrence: 'weekly' };
  // 30 Nov 2026 is a Monday in winter → 08:00 local = 07:00 UTC; reminder 06:50 UTC
  expect(dueOccurrence(ev, at('2026-11-30T06:50:00Z'))?.toISOString()).toBe('2026-11-30T07:00:00.000Z');
  expect(dueOccurrence(ev, at('2026-11-30T05:50:00Z'))).toBeNull();
});

test('recurring series that has ended sends nothing', () => {
  const ev = { start_date: '2026-11-01T09:00:00Z', reminder: 0, recurrence: 'daily', recurrence_end_date: '2026-11-05' };
  expect(dueOccurrence(ev, at('2026-11-20T09:00:00Z'))).toBeNull();
});

test('texts', () => {
  expect(startsText(0)).toBe('starts now');
  expect(startsText(30)).toBe('starts in 30 min');
  expect(startsText(60)).toBe('starts in 1 h');
  expect(startsText(1440)).toBe('is tomorrow');
});
