/**
 * Register hardening — SEC-002 follow-up
 *
 *  - validateRegister: password must be a string of 6..72 chars (bcrypt only
 *    uses the first 72 bytes); email capped at 100 (users.email column).
 *  - register controller: inserts trimmed values, caps the family name at
 *    100 chars, and runs the three inserts in ONE transaction.
 *
 * DB is mocked: duplicate-email check uses pool.query, the inserts use the
 * client from pool.connect().  SQL is matched by substring.  The controller
 * is called directly (no HTTP) so the auth rate limiter is not involved.
 */

process.env.JWT_SECRET = 'test-secret';

jest.mock('../src/config/db', () => ({ query: jest.fn(), connect: jest.fn() }));
const pool = require('../src/config/db');

jest.mock('bcryptjs', () => ({
  genSalt: jest.fn().mockResolvedValue('salt'),
  hash: jest.fn().mockResolvedValue('hashed'),
}));

const validateRegister = require('../src/utils/validation/registerValidation');
const register = require('../src/controllers/auth/register');

const valid = {
  first_name: 'Anna',
  last_name: 'Muster',
  email: 'anna@example.com',
  password: 'secret123',
};

describe('validateRegister', () => {
  test('a valid payload passes', () => {
    expect(validateRegister(valid).isValid).toBe(true);
  });

  test('password as an object {length:10} is invalid', () => {
    expect(validateRegister({ ...valid, password: { length: 10 } }).isValid).toBe(false);
  });

  test('password longer than 72 chars is invalid; exactly 72 is valid', () => {
    expect(validateRegister({ ...valid, password: 'a'.repeat(73) }).isValid).toBe(false);
    expect(validateRegister({ ...valid, password: 'a'.repeat(72) }).isValid).toBe(true);
  });

  test('password shorter than 6 chars is still invalid', () => {
    expect(validateRegister({ ...valid, password: '12345' }).isValid).toBe(false);
  });

  test('non-string email is invalid', () => {
    expect(validateRegister({ ...valid, email: ['a@b.c'] }).isValid).toBe(false);
    expect(validateRegister({ ...valid, email: 12345 }).isValid).toBe(false);
  });

  test('email over 100 chars is invalid; exactly 100 is valid', () => {
    const at = '@example.com';
    expect(validateRegister({ ...valid, email: 'a'.repeat(101 - at.length) + at }).isValid).toBe(false);
    expect(validateRegister({ ...valid, email: 'a'.repeat(100 - at.length) + at }).isValid).toBe(true);
  });

  test('email without @ is still invalid', () => {
    expect(validateRegister({ ...valid, email: 'anna.example.com' }).isValid).toBe(false);
  });
});

describe('register controller — trimmed values + one transaction', () => {
  let client;

  const res = () => {
    const r = {};
    r.status = jest.fn(() => r);
    r.json = jest.fn(() => r);
    return r;
  };

  function setupDb({ failOn = null } = {}) {
    pool.query.mockResolvedValue({ rows: [], rowCount: 0 }); // no existing user
    client = {
      release: jest.fn(),
      query: jest.fn(async (sql) => {
        if (failOn && sql.includes(failOn)) throw new Error('boom');
        if (sql.includes('INSERT INTO users')) return { rows: [{ id: 7, first_name: 'Anna', last_name: 'Muster', email: 'anna@example.com' }] };
        if (sql.includes('INSERT INTO families')) return { rows: [{ id: 70 }] };
        return { rows: [], rowCount: 1 };
      }),
    };
    pool.connect.mockResolvedValue(client);
  }

  const sqls = () => client.query.mock.calls.map(([sql]) => sql);
  const callFor = (fragment) => client.query.mock.calls.find(([sql]) => sql.includes(fragment));

  beforeEach(() => jest.clearAllMocks());

  test('success: BEGIN, three inserts on the client, COMMIT, client released', async () => {
    setupDb();
    const r = res();
    await register({ body: { ...valid } }, r);

    expect(r.status).toHaveBeenCalledWith(201);
    const order = sqls();
    expect(order[0]).toBe('BEGIN');
    const iUser = order.findIndex(s => s.includes('INSERT INTO users'));
    const iFam = order.findIndex(s => s.includes('INSERT INTO families'));
    const iMem = order.findIndex(s => s.includes('INSERT INTO family_members'));
    const iCommit = order.indexOf('COMMIT');
    expect(iUser).toBeGreaterThan(0);
    expect(iFam).toBeGreaterThan(iUser);
    expect(iMem).toBeGreaterThan(iFam);
    expect(iCommit).toBeGreaterThan(iMem);
    expect(order).not.toContain('ROLLBACK');
    // No insert escapes the transaction via pool.query
    expect(pool.query.mock.calls.some(([sql]) => sql.includes('INSERT'))).toBe(false);
    expect(client.release).toHaveBeenCalled();
  });

  test('a thrown family insert → ROLLBACK, no COMMIT, 500, client released', async () => {
    setupDb({ failOn: 'INSERT INTO families' });
    const spy = jest.spyOn(console, 'error').mockImplementation(() => {});
    const r = res();
    await register({ body: { ...valid } }, r);

    expect(r.status).toHaveBeenCalledWith(500);
    expect(sqls()).toContain('ROLLBACK');
    expect(sqls()).not.toContain('COMMIT');
    expect(sqls().some(s => s.includes('INSERT INTO family_members'))).toBe(false);
    expect(client.release).toHaveBeenCalled();
    expect(spy).toHaveBeenCalledWith('Register error:', 'boom');
    spy.mockRestore();
  });

  test('inserts trimmed first_name, last_name and email', async () => {
    setupDb();
    await register({ body: { ...valid, first_name: '  Anna ', last_name: ' Muster  ', email: '  anna@example.com ' } }, res());

    const [, params] = callFor('INSERT INTO users');
    expect(params[0]).toBe('Anna');
    expect(params[1]).toBe('Muster');
    expect(params[5]).toBe('anna@example.com');
    const [, famParams] = callFor('INSERT INTO families');
    expect(famParams[0]).toBe("Anna's Family");
  });

  test('a 100-char first_name yields a family name of at most 100 chars', async () => {
    setupDb();
    const r = res();
    const first_name = 'A'.repeat(100);
    await register({ body: { ...valid, first_name } }, r);

    expect(r.status).toHaveBeenCalledWith(201);
    const [, famParams] = callFor('INSERT INTO families');
    expect(famParams[0].length).toBeLessThanOrEqual(100);
    expect(famParams[0].startsWith(first_name)).toBe(true);
  });
});
