import { shouldSignOut, _pickRenewed, setOnRenewedToken } from '../../../mobile/src/api/axios';
import storage from '../../../mobile/src/utils/storage';

jest.mock('../../../mobile/src/utils/storage', () => ({ __esModule: true, default: { getItem: jest.fn() } }));

const err = (status, auth, url = '/events') => ({ response: { status }, config: { url, headers: auth ? { authorization: auth } : {} } });

test('signs out only when the server rejected the key that is in use now', () => {
  expect(shouldSignOut(err(401, 'Bearer abc'), 'abc')).toBe(true);
});
test('a request sent WITHOUT a key (phone locked) never signs out', () => {
  expect(shouldSignOut(err(401, undefined), 'abc')).toBe(false);
});
test('a 401 for an older key (in flight before sign-in / renewal) never signs out', () => {
  expect(shouldSignOut(err(401, 'Bearer old'), 'new')).toBe(false);
});
test('other errors and login/register never sign out', () => {
  expect(shouldSignOut(err(500, 'Bearer abc'), 'abc')).toBe(false);
  expect(shouldSignOut(err(401, 'Bearer abc', '/auth/login'), 'abc')).toBe(false);
});

const fresh = 'aaa.bbb.ccc';
const resp = (sent) => ({ headers: { 'x-renewed-token': fresh }, config: { headers: { authorization: `Bearer ${sent}` } } });

test('a renewed key is accepted for the key still in use', async () => {
  const cb = jest.fn(); setOnRenewedToken(cb);
  storage.getItem.mockResolvedValue('key-A');
  await _pickRenewed(resp('key-A'));
  expect(cb).toHaveBeenCalledWith(fresh, 'key-A');
});
test('a renewal arriving after an account switch is thrown away', async () => {
  const cb = jest.fn(); setOnRenewedToken(cb);
  storage.getItem.mockResolvedValue('key-B');   // B signed in meanwhile
  await _pickRenewed(resp('key-A'));
  expect(cb).not.toHaveBeenCalled();
});
