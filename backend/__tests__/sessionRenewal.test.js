process.env.JWT_SECRET = 'test-secret';
jest.mock('../src/config/db', () => ({ query: jest.fn() }));
const pool = require('../src/config/db');
const jwt = require('jsonwebtoken');
const verifyToken = require('../src/middleware/auth');

const run = (token) => new Promise((resolve) => {
  const headers = {};
  const res = {
    setHeader: (k, v) => { headers[k] = v; },
    status(code) { this.code = code; return this; },
    json(body) { resolve({ status: this.code, body, headers }); return this; },
  };
  verifyToken({ headers: { authorization: `Bearer ${token}` } }, res, () => resolve({ status: 'next', headers }));
});

beforeEach(() => pool.query.mockReset());

test('a token older than a day gets a fresh 7-day token with the DB version', async () => {
  pool.query.mockResolvedValue({ rows: [{ token_version: 2 }] });
  const old = jwt.sign({ id: 5, token_version: 2, iat: Math.floor(Date.now() / 1000) - 2 * 86400 }, 'test-secret', { expiresIn: '7d' });
  const r = await run(old);
  expect(r.status).toBe('next');
  const fresh = jwt.verify(r.headers['X-Renewed-Token'], 'test-secret');
  expect(fresh).toMatchObject({ id: 5, token_version: 2 });
  expect(fresh.exp - fresh.iat).toBe(7 * 86400);
});

test('a fresh token is not renewed', async () => {
  pool.query.mockResolvedValue({ rows: [{ token_version: 0 }] });
  const r = await run(jwt.sign({ id: 5, token_version: 0 }, 'test-secret', { expiresIn: '7d' }));
  expect(r.status).toBe('next');
  expect(r.headers['X-Renewed-Token']).toBeUndefined();
});

test('after a password reset an old token is rejected and never renewed', async () => {
  pool.query.mockResolvedValue({ rows: [{ token_version: 3 }] });
  const old = jwt.sign({ id: 5, token_version: 2, iat: Math.floor(Date.now() / 1000) - 2 * 86400 }, 'test-secret', { expiresIn: '7d' });
  const r = await run(old);
  expect(r.status).toBe(401);
  expect(r.headers['X-Renewed-Token']).toBeUndefined();
});

test('an expired token is rejected, not renewed', async () => {
  const expired = jwt.sign({ id: 5, token_version: 0, iat: Math.floor(Date.now() / 1000) - 8 * 86400, exp: Math.floor(Date.now() / 1000) - 86400 }, 'test-secret');
  const r = await run(expired);
  expect(r.status).toBe(401);
  expect(pool.query).not.toHaveBeenCalled();
});

test('renewal stops 90 days after the original sign-in', async () => {
  pool.query.mockResolvedValue({ rows: [{ token_version: 0 }] });
  const now = Math.floor(Date.now() / 1000);
  const t = jwt.sign({ id: 5, token_version: 0, auth_time: now - 91 * 86400, iat: now - 2 * 86400 }, 'test-secret', { expiresIn: '7d' });
  const r = await run(t);
  expect(r.status).toBe('next');                       // still valid until it expires
  expect(r.headers['X-Renewed-Token']).toBeUndefined(); // but no longer renewed
});

test('the original sign-in time is carried through renewals', async () => {
  pool.query.mockResolvedValue({ rows: [{ token_version: 0 }] });
  const now = Math.floor(Date.now() / 1000);
  const t = jwt.sign({ id: 5, token_version: 0, iat: now - 2 * 86400 }, 'test-secret', { expiresIn: '7d' });
  const r = await run(t);
  expect(jwt.verify(r.headers['X-Renewed-Token'], 'test-secret').auth_time).toBe(now - 2 * 86400);
});
