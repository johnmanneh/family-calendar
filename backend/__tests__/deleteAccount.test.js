/**
 * deleteAccount controller — SEC-002 pass 2
 *
 * Rule: a managed child belongs to a FAMILY, not a person.
 *   - Family still has adults  → keep it, hand the child to one remaining adult.
 *   - No adults left           → delete the family and everything in it.
 *   - Child with no family left → delete the child.
 *   - The user's standalone tasks (event_id IS NULL) are deleted.
 *
 * DB is mocked: auth middleware uses pool.query, the controller uses the
 * client from pool.connect().  SQL is matched by substring.
 */

const jwt = require('jsonwebtoken');
process.env.JWT_SECRET = 'test-secret';

const createApp = require('../src/createApp');

const mockClient = { query: jest.fn(), release: jest.fn() };

jest.mock('../src/config/db', () => ({ query: jest.fn(), connect: jest.fn() }));
const pool = require('../src/config/db');

jest.mock('../src/utils/sseClients', () => ({ broadcast: jest.fn(), revokeUser: jest.fn() }));
jest.mock('../src/utils/sendPush', () => jest.fn());
jest.mock('../src/utils/insertNotification', () => jest.fn());
jest.mock('../src/utils/notifyUser', () => jest.fn());
jest.mock('../src/utils/avatarStore', () => ({
  ...jest.requireActual('../src/utils/avatarStore'),
  deleteAvatar: jest.fn().mockResolvedValue(undefined),
}));
const { deleteAvatar } = require('../src/utils/avatarStore');

const request = require('supertest');

const USER = 1;
const token = () => jwt.sign({ id: USER, token_version: 0 }, 'test-secret', { expiresIn: '1h' });

/**
 * Fake DB for one scenario.
 *   families:  [{ id, adults: [ids remaining after the user leaves], hasAdmin }]
 *              hasAdmin: another admin/owner adult still remains in the family
 *   children:  ids of managed children linked to the user / their families
 *   orphans:   ids of children left with no family_members row
 */
function setupDb({ families = [], children = [], orphans = [], failOn = null } = {}) {
  pool.query.mockImplementation((sql) => {
    if (sql.includes('FROM users WHERE id')) return Promise.resolve({ rows: [{ token_version: 0 }], rowCount: 1 });
    return Promise.resolve({ rows: [], rowCount: 0 });
  });
  pool.connect.mockResolvedValue(mockClient);
  mockClient.query.mockImplementation((sql, params) => {
    if (failOn && sql.includes(failOn)) return Promise.reject(new Error('boom'));
    if (sql.includes('SELECT family_id FROM family_members WHERE user_id')) {
      return Promise.resolve({ rows: families.map(f => ({ family_id: String(f.id) })) });
    }
    if (sql.includes('AS child_id')) {
      return Promise.resolve({ rows: children.map(id => ({ child_id: id })) });
    }
    if (sql.includes('AS adults')) {
      const fam = families.find(f => Number(f.id) === Number(params[0]));
      const adults = fam ? fam.adults : [];
      return Promise.resolve({ rows: [{ adults: adults.length, heir: adults[0] ?? null }] });
    }
    if (sql.includes("role IN ('admin','owner')")) {
      const fam = families.find(f => Number(f.id) === Number(params[0]));
      return Promise.resolve({ rows: fam && fam.hasAdmin ? [{ '?column?': 1 }] : [] });
    }
    if (sql.includes('AS orphan_id')) {
      return Promise.resolve({ rows: orphans.map(id => ({ orphan_id: id })) });
    }
    return Promise.resolve({ rows: [], rowCount: 1 });
  });
}

const calls = () => mockClient.query.mock.calls.map(([sql, params]) => ({ sql, params: params || [] }));
const ran = (fragment, params) => calls().some(c =>
  c.sql.includes(fragment) && (!params || JSON.stringify(c.params.map(Number)) === JSON.stringify(params.map(Number)))
);
const del = () => request(createApp()).delete('/api/auth/account').set('Authorization', `Bearer ${token()}`);

beforeEach(() => jest.clearAllMocks());

describe('DELETE /api/auth/account — clean slate + empty-family cleanup', () => {
  test('(a) leaving a 2-adult family keeps it and hands the child to the remaining adult', async () => {
    setupDb({ families: [{ id: 10, adults: [2] }], children: [50] });
    const res = await del();
    expect(res.status).toBe(200);

    expect(ran('DELETE FROM families')).toBe(false);
    expect(ran('DELETE FROM events WHERE family_id')).toBe(false);
    // Child reassigned to adult 2 (not NULL), scoped to family 10
    const reassign = calls().find(c => c.sql.includes('UPDATE users SET managed_by = $1') && c.sql.includes('family_id = $3'));
    expect(reassign).toBeDefined();
    expect(reassign.params.map(Number)).toEqual([2, USER, 10]);
    expect(reassign.params[0]).not.toBeNull();
    expect(ran('DELETE FROM users WHERE id = $1', [USER])).toBe(true);
  });

  test('(b) last adult leaving deletes the family, its events, its tasks and its child', async () => {
    setupDb({ families: [{ id: 20, adults: [] }], children: [60], orphans: [60] });
    const res = await del();
    expect(res.status).toBe(200);

    expect(ran('DELETE FROM tasks WHERE family_id = $1 OR event_id IN (SELECT id FROM events WHERE family_id = $1)', [20])).toBe(true);
    expect(ran('DELETE FROM events WHERE family_id = $1', [20])).toBe(true);
    expect(ran('DELETE FROM groups WHERE family_id = $1', [20])).toBe(true);
    expect(ran('DELETE FROM calendar_permissions WHERE family_id = $1', [20])).toBe(true);
    expect(ran('DELETE FROM messages WHERE family_id = $1', [20])).toBe(true);
    expect(ran('DELETE FROM family_members WHERE family_id = $1', [20])).toBe(true);
    expect(ran('DELETE FROM families WHERE id = $1', [20])).toBe(true);
    // Tasks must go before events (tasks.event_id is ON DELETE SET NULL)
    const order = calls().map(c => c.sql);
    expect(order.findIndex(s => s.includes('DELETE FROM tasks WHERE family_id')))
      .toBeLessThan(order.findIndex(s => s.includes('DELETE FROM events WHERE family_id')));
    // Orphaned child deleted
    const childDelete = calls().find(c => c.sql.includes('DELETE FROM users WHERE id = ANY('));
    expect(childDelete).toBeDefined();
    expect(childDelete.params[0].map(Number)).toEqual([60]);
    // No reassignment when no adult remains
    expect(ran('UPDATE users SET managed_by = $1')).toBe(false);
  });

  test('(c) personal family (user alone) is removed', async () => {
    setupDb({ families: [{ id: 30, adults: [] }] });
    const res = await del();
    expect(res.status).toBe(200);
    expect(ran('DELETE FROM events WHERE family_id = $1', [30])).toBe(true);
    expect(ran('DELETE FROM families WHERE id = $1', [30])).toBe(true);
    // No orphans → no child delete
    expect(ran('DELETE FROM users WHERE id = ANY(')).toBe(false);
  });

  test('mixed: shared family is kept, personal family is deleted', async () => {
    setupDb({ families: [{ id: 10, adults: [2] }, { id: 30, adults: [] }] });
    await del();
    expect(ran('DELETE FROM families WHERE id = $1', [30])).toBe(true);
    expect(ran('DELETE FROM families WHERE id = $1', [10])).toBe(false);
  });

  test('(d) standalone tasks created by the user are deleted', async () => {
    setupDb({});
    const res = await del();
    expect(res.status).toBe(200);
    expect(ran('DELETE FROM tasks WHERE created_by = $1 AND event_id IS NULL', [USER])).toBe(true);
    // Deleted before created_by is nulled, otherwise nothing would match
    const order = calls().map(c => c.sql);
    expect(order.findIndex(s => s.includes('AND event_id IS NULL')))
      .toBeLessThan(order.findIndex(s => s.includes('UPDATE tasks    SET created_by = NULL')));
  });

  test('(e) COMMIT on success', async () => {
    setupDb({ families: [{ id: 10, adults: [2] }] });
    const res = await del();
    expect(res.status).toBe(200);
    const sqls = calls().map(c => c.sql);
    expect(sqls[0]).toBe('BEGIN');
    expect(sqls).toContain('COMMIT');
    expect(sqls).not.toContain('ROLLBACK');
    expect(mockClient.release).toHaveBeenCalled();
  });

  test('(e) ROLLBACK on a thrown error', async () => {
    setupDb({ families: [{ id: 20, adults: [] }], failOn: 'DELETE FROM families WHERE id' });
    const res = await del();
    expect(res.status).toBe(500);
    const sqls = calls().map(c => c.sql);
    expect(sqls).toContain('ROLLBACK');
    expect(sqls).not.toContain('COMMIT');
    expect(mockClient.release).toHaveBeenCalled();
  });
});

describe('DELETE /api/auth/account — Cloudinary avatar cleanup', () => {
  const avatarIds = () => deleteAvatar.mock.calls.map(([id]) => Number(id));

  test('(a) deletes the departing user\'s avatar', async () => {
    setupDb({});
    const res = await del();
    expect(res.status).toBe(200);
    expect(avatarIds()).toEqual([USER]);
  });

  test('(b) deletes a removed child\'s avatar but not a reassigned child\'s', async () => {
    // Family 20 is deleted with child 60; family 10 survives and keeps child 50
    setupDb({ families: [{ id: 10, adults: [2] }, { id: 20, adults: [] }], children: [50, 60], orphans: [60] });
    const res = await del();
    expect(res.status).toBe(200);
    expect(avatarIds()).toEqual(expect.arrayContaining([USER, 60]));
    expect(avatarIds()).not.toContain(50);
  });

  test('(c) a Cloudinary failure still returns 200 and keeps the COMMIT', async () => {
    deleteAvatar.mockRejectedValueOnce(new Error('cloudinary down'));
    setupDb({ families: [{ id: 20, adults: [] }], children: [60], orphans: [60] });
    const res = await del();
    expect(res.status).toBe(200);
    const sqls = calls().map(c => c.sql);
    expect(sqls).toContain('COMMIT');
    expect(sqls).not.toContain('ROLLBACK');
    expect(deleteAvatar).toHaveBeenCalledTimes(2);
  });

  test('avatar cleanup is not attempted when the transaction rolls back', async () => {
    setupDb({ families: [{ id: 20, adults: [] }], failOn: 'DELETE FROM families WHERE id' });
    await del();
    expect(deleteAvatar).not.toHaveBeenCalled();
  });
});

describe('DELETE /api/auth/account — a kept family never loses its last admin', () => {
  const promotions = () => calls().filter(c => c.sql.includes("UPDATE family_members SET role = 'admin'"));

  test('kept family whose only admin was the user → earliest-joined remaining adult is promoted', async () => {
    setupDb({ families: [{ id: 10, adults: [2, 3], hasAdmin: false }], children: [50] });
    const res = await del();
    expect(res.status).toBe(200);

    expect(promotions()).toHaveLength(1);
    const promo = promotions()[0];
    expect(promo.params.map(Number)).toEqual([10]);
    expect(promo.sql).toMatch(/ORDER BY fm\.joined_at ASC, fm\.id ASC LIMIT 1/);
    // Promotion happens after the child is handed over
    const order = calls().map(c => c.sql);
    expect(order.findIndex(s => s.includes('UPDATE users SET managed_by = $1')))
      .toBeLessThan(order.findIndex(s => s.includes("UPDATE family_members SET role = 'admin'")));
    expect(order).toContain('COMMIT');
  });

  test('kept family that still has another admin → no promotion', async () => {
    setupDb({ families: [{ id: 10, adults: [2], hasAdmin: true }] });
    const res = await del();
    expect(res.status).toBe(200);
    expect(ran("role IN ('admin','owner')", [10])).toBe(true);
    expect(promotions()).toHaveLength(0);
  });

  test('promotion only ever targets a non-managed adult, never a child', async () => {
    setupDb({ families: [{ id: 10, adults: [2], hasAdmin: false }], children: [50] });
    await del();
    const promo = promotions()[0];
    expect(promo).toBeDefined();
    expect(promo.sql).toMatch(/JOIN users u ON u\.id = fm\.user_id/);
    expect(promo.sql).toMatch(/u\.is_managed = false/);
    // The admin check itself ignores managed children
    const check = calls().find(c => c.sql.includes("role IN ('admin','owner')"));
    expect(check.sql).toMatch(/u\.is_managed = false/);
  });

  test('deleted family (no adults left) → no admin check, no promotion', async () => {
    setupDb({ families: [{ id: 20, adults: [] }] });
    await del();
    expect(ran("role IN ('admin','owner')")).toBe(false);
    expect(promotions()).toHaveLength(0);
  });
});
