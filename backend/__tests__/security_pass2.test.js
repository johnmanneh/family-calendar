/**
 * Security Pass-2 tests — TDD (SEC-002 hardening, pass 1 of backlog)
 *
 * Items covered:
 *  1. POST /api/scan          — per-user rate limiter (SEC-002 #6)
 *  2. POST /api/auth/avatar   — per-user rate limiter (SEC-002 #20)
 *  3. Register validation     — caps/validates every persisted field (SEC-002 #7)
 *  4. Register error log      — logs error.message only (SEC-002 #14)
 *  5. setActiveFamily         — invite_code only for admin or owner (SEC-002 #19)
 */

const request = require('supertest');
const jwt     = require('jsonwebtoken');

process.env.JWT_SECRET = 'test-secret';

const createApp = require('../src/createApp');
const validateRegister = require('../src/utils/validation/registerValidation');

// ── DB mock (must precede source imports) ────────────────────────────────────
jest.mock('../src/config/db', () => {
  const pool = { query: jest.fn(), connect: jest.fn() };
  return pool;
});

const pool = require('../src/config/db');

// ── Side-effect mocks ─────────────────────────────────────────────────────────
jest.mock('../src/utils/sseClients', () => ({
  broadcast:           jest.fn(),
  beginSubscription:   jest.fn(() => ({ revokedFamilies: new Set(), revoked: false })),
  finishSubscription:  jest.fn(),
  addClient:           jest.fn(),
  removeClient:        jest.fn(),
  addUserClient:       jest.fn(),
  removeUserClient:    jest.fn(),
}));
jest.mock('../src/utils/sendPush',           () => jest.fn());
jest.mock('../src/utils/insertNotification', () => jest.fn());
jest.mock('../src/utils/notifyUser',         () => jest.fn());
jest.mock('../src/utils/sendEmail',          () => jest.fn().mockResolvedValue(true));

// ── Helpers ───────────────────────────────────────────────────────────────────
function makeToken(userId = 1, extra = {}) {
  return jwt.sign(
    { id: userId, token_version: 0, ...extra },
    process.env.JWT_SECRET,
    { expiresIn: '1h' }
  );
}

function rateLimitHeader(res) {
  return res.headers['ratelimit-limit'] || res.headers['x-ratelimit-limit'];
}

const validRegister = {
  first_name: 'Anna',
  last_name:  'Muster',
  email:      'anna@example.com',
  password:   'secret123',
};

const app = createApp();

beforeEach(() => {
  pool.query.mockReset();
  pool.query.mockImplementation((sql) => {
    if (sql.includes('FROM users WHERE id'))
      return Promise.resolve({ rows: [{ token_version: 0 }] });
    return Promise.resolve({ rows: [], rowCount: 0 });
  });
});

// ═══════════════════════════════════════════════════════════════════════════════
// 1. Rate-limit on scan endpoints
// ═══════════════════════════════════════════════════════════════════════════════
describe('1. Rate-limit on scan endpoints', () => {
  test('POST /api/scan response includes RateLimit header', async () => {
    const res = await request(app)
      .post('/api/scan')
      .set('Authorization', `Bearer ${makeToken()}`);
    expect(rateLimitHeader(res)).toBeDefined();
  });

  test('POST /api/scan/import response includes RateLimit header', async () => {
    const res = await request(app)
      .post('/api/scan/import')
      .set('Authorization', `Bearer ${makeToken()}`)
      .send({ events: [] });
    expect(rateLimitHeader(res)).toBeDefined();
  });

  test('POST /api/scan/check response includes RateLimit header', async () => {
    const res = await request(app)
      .post('/api/scan/check')
      .set('Authorization', `Bearer ${makeToken()}`)
      .send({ events: [] });
    expect(rateLimitHeader(res)).toBeDefined();
  });
});

// ═══════════════════════════════════════════════════════════════════════════════
// 2. Rate-limit on avatar uploads
// ═══════════════════════════════════════════════════════════════════════════════
describe('2. Rate-limit on avatar uploads', () => {
  test('POST /api/auth/avatar response includes RateLimit header', async () => {
    const res = await request(app)
      .post('/api/auth/avatar')
      .set('Authorization', `Bearer ${makeToken()}`);
    expect(rateLimitHeader(res)).toBeDefined();
  });

  test('POST /api/family/children/:id/avatar response includes RateLimit header', async () => {
    const res = await request(app)
      .post('/api/family/children/5/avatar')
      .set('Authorization', `Bearer ${makeToken()}`);
    expect(rateLimitHeader(res)).toBeDefined();
  });
});

// ═══════════════════════════════════════════════════════════════════════════════
// 3. Register input validation
// ═══════════════════════════════════════════════════════════════════════════════
describe('3. Register input validation', () => {
  test('a valid payload still passes', () => {
    expect(validateRegister(validRegister).isValid).toBe(true);
    expect(validateRegister({
      ...validRegister, age: 34, address: 'Städtle 1, Vaduz', occupation: 'Developer',
    }).isValid).toBe(true);
  });

  test('blank (whitespace-only) first_name is rejected', () => {
    expect(validateRegister({ ...validRegister, first_name: '   ' }).isValid).toBe(false);
  });

  test('first_name / last_name over 100 chars are rejected', () => {
    expect(validateRegister({ ...validRegister, first_name: 'a'.repeat(101) }).isValid).toBe(false);
    expect(validateRegister({ ...validRegister, last_name:  'a'.repeat(101) }).isValid).toBe(false);
  });

  test('email over 254 chars is rejected', () => {
    const email = `${'a'.repeat(250)}@example.com`;
    expect(validateRegister({ ...validRegister, email }).isValid).toBe(false);
  });

  test('non-string fields are rejected', () => {
    expect(validateRegister({ ...validRegister, last_name: ['x'] }).isValid).toBe(false);
    expect(validateRegister({ ...validRegister, email: { $ne: '' } }).isValid).toBe(false);
  });

  test('age must be an integer 0..120 when present', () => {
    expect(validateRegister({ ...validRegister, age: 'abc' }).isValid).toBe(false);
    expect(validateRegister({ ...validRegister, age: 12.5 }).isValid).toBe(false);
    expect(validateRegister({ ...validRegister, age: -1 }).isValid).toBe(false);
    expect(validateRegister({ ...validRegister, age: 121 }).isValid).toBe(false);
    expect(validateRegister({ ...validRegister, age: 0 }).isValid).toBe(true);
    expect(validateRegister({ ...validRegister, age: 120 }).isValid).toBe(true);
  });

  test('address over 200 chars / occupation over 100 chars are rejected', () => {
    expect(validateRegister({ ...validRegister, address: 'a'.repeat(201) }).isValid).toBe(false);
    expect(validateRegister({ ...validRegister, occupation: 'a'.repeat(101) }).isValid).toBe(false);
  });

  test('POST /api/auth/register with oversized last_name → 400, no INSERT', async () => {
    const res = await request(app)
      .post('/api/auth/register')
      .send({ ...validRegister, last_name: 'a'.repeat(500) });
    expect(res.status).toBe(400);
    const inserts = pool.query.mock.calls.filter(([sql]) => /INSERT INTO users/.test(sql));
    expect(inserts).toHaveLength(0);
  });

  test('POST /api/auth/register with out-of-range age → 400, no INSERT', async () => {
    const res = await request(app)
      .post('/api/auth/register')
      .send({ ...validRegister, age: 999 });
    expect(res.status).toBe(400);
    const inserts = pool.query.mock.calls.filter(([sql]) => /INSERT INTO users/.test(sql));
    expect(inserts).toHaveLength(0);
  });

  test('POST /api/auth/register with non-integer age → 400', async () => {
    const res = await request(app)
      .post('/api/auth/register')
      .send({ ...validRegister, age: 'twelve' });
    expect(res.status).toBe(400);
  });
});

// ═══════════════════════════════════════════════════════════════════════════════
// 4. Register error log — message only
// ═══════════════════════════════════════════════════════════════════════════════
describe('4. Register error log', () => {
  test('logs error.message, not the full error object', async () => {
    const spy = jest.spyOn(console, 'error').mockImplementation(() => {});
    const err = new Error('db exploded');
    pool.query.mockImplementation(() => Promise.reject(err));

    const res = await request(app)
      .post('/api/auth/register')
      .send(validRegister);

    expect(res.status).toBe(500);
    const registerLogs = spy.mock.calls.filter(([first]) => first === 'Register error:');
    expect(registerLogs.length).toBeGreaterThan(0);
    for (const args of registerLogs) {
      expect(args).not.toContain(err);
      expect(args).toContain('db exploded');
    }
    spy.mockRestore();
  });
});

// ═══════════════════════════════════════════════════════════════════════════════
// 5. setActiveFamily — invite_code only for admin or owner
// ═══════════════════════════════════════════════════════════════════════════════
describe('5. setActiveFamily invite_code visibility', () => {
  function mockActiveFamily(role) {
    pool.query.mockImplementation((sql) => {
      if (sql.includes('FROM users WHERE id'))
        return Promise.resolve({ rows: [{ token_version: 0 }] });
      if (sql.includes('FROM family_members WHERE user_id = $1 AND family_id = $2'))
        return Promise.resolve({ rows: [{ role }], rowCount: 1 });
      if (sql.includes('FROM families WHERE id'))
        return Promise.resolve({
          rows: [{ id: 7, name: 'Fam', invite_code: 'SECRETCODE', is_personal: false }],
          rowCount: 1,
        });
      return Promise.resolve({ rows: [], rowCount: 0 });
    });
  }

  test("role 'member' → response family has NO invite_code", async () => {
    mockActiveFamily('member');
    const res = await request(app)
      .patch('/api/family/active')
      .set('Authorization', `Bearer ${makeToken()}`)
      .send({ family_id: 7 });
    expect(res.status).toBe(200);
    expect(res.body.family).toBeDefined();
    expect(res.body.family).not.toHaveProperty('invite_code');
    expect(JSON.stringify(res.body)).not.toContain('SECRETCODE');
  });

  test("role 'admin' → invite_code present", async () => {
    mockActiveFamily('admin');
    const res = await request(app)
      .patch('/api/family/active')
      .set('Authorization', `Bearer ${makeToken()}`)
      .send({ family_id: 7 });
    expect(res.status).toBe(200);
    expect(res.body.family.invite_code).toBe('SECRETCODE');
  });

  test("role 'owner' → invite_code present", async () => {
    mockActiveFamily('owner');
    const res = await request(app)
      .patch('/api/family/active')
      .set('Authorization', `Bearer ${makeToken()}`)
      .send({ family_id: 7 });
    expect(res.status).toBe(200);
    expect(res.body.family.invite_code).toBe('SECRETCODE');
  });
});
