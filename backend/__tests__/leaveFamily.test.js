/**
 * leaveFamily controller — SEC-002 follow-up
 *
 * When the last admin leaves, the family is never left without an admin,
 * and the promoted member must be an ADULT (is_managed = false), never a
 * managed child.
 *
 * DB is mocked: the controller uses the client from pool.connect().
 * The fake client evaluates the promotion against an in-memory member list
 * so the test checks WHO gets promoted, not just the SQL text.
 */

jest.mock('../src/config/db', () => ({ query: jest.fn(), connect: jest.fn() }));
const pool = require('../src/config/db');

jest.mock('../src/utils/sseClients', () => ({ revokeFamily: jest.fn() }));

const leaveFamily = require('../src/controllers/family/leaveFamily');

const USER = 1;
const FAMILY = 10;

const res = () => {
  const r = {};
  r.status = jest.fn(() => r);
  r.json = jest.fn(() => r);
  return r;
};

// members: remaining rows after the user leaves (joined_at as numbers for ordering)
function setupClient({ role = 'admin', members = [], users = {} }) {
  const client = { release: jest.fn() };
  client.query = jest.fn(async (sql, params) => {
    if (sql.includes('WHERE fm.user_id = $1 AND fm.family_id = $2')) {
      return { rows: [{ family_id: FAMILY, role, is_personal: false, member_count: members.length + 1 }] };
    }
    if (sql.includes("role IN ('admin','owner')")) {
      return { rows: members.some(m => ['admin', 'owner'].includes(m.role)) ? [{}] : [] };
    }
    if (sql.includes("UPDATE family_members SET role = 'admin'")) {
      // Emulate the promotion: honour an is_managed filter only if the SQL has one
      const adultsOnly = /is_managed\s*=\s*false/.test(sql);
      const candidates = members
        .filter(m => !adultsOnly || users[m.user_id].is_managed === false)
        .sort((a, b) => a.joined_at - b.joined_at || a.id - b.id);
      if (candidates[0]) candidates[0].role = 'admin';
      return { rows: [], rowCount: candidates[0] ? 1 : 0 };
    }
    if (sql.includes('ORDER BY member_count')) return { rows: [{ family_id: 20, is_personal: true, member_count: 1 }] };
    return { rows: [], rowCount: 1 };
  });
  pool.connect.mockResolvedValue(client);
  return client;
}

beforeEach(() => jest.clearAllMocks());

describe('leaveFamily — admin hand-over', () => {
  test('sole admin leaves with a remaining adult and an earlier-joined child → the ADULT is promoted', async () => {
    const members = [
      { id: 101, user_id: 50, role: 'member', joined_at: 1 }, // managed child, joined first
      { id: 102, user_id: 2,  role: 'member', joined_at: 2 }, // adult
    ];
    const users = { 50: { is_managed: true }, 2: { is_managed: false } };
    const client = setupClient({ members, users });

    const r = res();
    await leaveFamily({ user: { id: USER }, body: { family_id: FAMILY } }, r);

    expect(r.status).toHaveBeenCalledWith(200);
    expect(members.find(m => m.user_id === 2).role).toBe('admin');
    expect(members.find(m => m.user_id === 50).role).toBe('member');

    const promo = client.query.mock.calls.find(([sql]) => sql.includes("UPDATE family_members SET role = 'admin'"));
    expect(promo[1].map(Number)).toEqual([FAMILY]);
    expect(promo[0]).toMatch(/JOIN users u ON u\.id = fm\.user_id/);
    expect(client.query.mock.calls.map(([sql]) => sql)).toContain('COMMIT');
  });

  test('another admin remains → no promotion', async () => {
    const members = [
      { id: 101, user_id: 2, role: 'admin', joined_at: 1 },
      { id: 102, user_id: 3, role: 'member', joined_at: 2 },
    ];
    const users = { 2: { is_managed: false }, 3: { is_managed: false } };
    const client = setupClient({ members, users });

    await leaveFamily({ user: { id: USER }, body: { family_id: FAMILY } }, res());

    expect(client.query.mock.calls.some(([sql]) => sql.includes("UPDATE family_members SET role = 'admin'"))).toBe(false);
  });

  test('a non-admin leaving never triggers a promotion', async () => {
    const members = [{ id: 102, user_id: 2, role: 'member', joined_at: 2 }];
    const client = setupClient({ role: 'member', members, users: { 2: { is_managed: false } } });

    await leaveFamily({ user: { id: USER }, body: { family_id: FAMILY } }, res());

    expect(client.query.mock.calls.some(([sql]) => sql.includes("UPDATE family_members SET role = 'admin'"))).toBe(false);
  });
});
