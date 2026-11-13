const { _markExisting: markExisting } = require('../src/controllers/scan/scan');

const db = rows => ({ query: async () => ({ rows }) });
const slot = (d, s, e) => ({ start_date: `${d}T${s}:00.000Z`, end_date: `${d}T${e}:00.000Z` });

test('re-scan: same slot is "already there" even if the title is worded differently', async () => {
  const existing = [{ title: 'Sport', is_all_day: false, ...slot('2026-11-18', '07:00', '10:45') }];
  const items = [
    { title: 'Sport (Gruppe Fuchs)', all_day: false, ...slot('2026-11-18', '07:00', '10:45') },
    { title: 'Schwimmen', all_day: false, ...slot('2026-11-25', '07:00', '10:45') },   // missing → add
  ];
  expect(await markExisting(db(existing), 5, items)).toEqual([true, false]);
});

test('different time on the same day is not a duplicate', async () => {
  const existing = [{ title: 'Vormittag', is_all_day: false, ...slot('2026-11-16', '07:00', '10:45') }];
  const items = [{ title: 'Nachmittag', all_day: false, ...slot('2026-11-16', '12:30', '14:30') }];
  expect(await markExisting(db(existing), 5, items)).toEqual([false]);
});

test('all-day: same day + similar title matches; the same slot twice in one sheet adds once', async () => {
  const existing = [{ title: 'Waldmorgen', is_all_day: true, start_date: '2026-11-27T00:00:00.000Z' }];
  const items = [
    { title: 'Waldmorgen Gruppe Fuchs', all_day: true, start_date: '2026-11-27', end_date: '2026-11-27' },
    { title: 'Vormittag', all_day: false, ...slot('2026-11-19', '07:00', '10:45') },
    { title: 'Vormittag Kindergarten', all_day: false, ...slot('2026-11-19', '07:00', '10:45') },
  ];
  expect(await markExisting(db(existing), 5, items)).toEqual([true, false, true]);
});
