import axios from 'axios';
import storage from '../utils/storage';

export const SERVER_URL = 'https://family-calendar-production-33b3.up.railway.app';
export const BASE_URL   = `${SERVER_URL}/api`;

const API = axios.create({
  baseURL: BASE_URL,
});

// Before every request, read the JWT from device storage and attach it
API.interceptors.request.use(async (config) => {
  let token = null;
  try { token = await storage.getItem('token'); } catch { /* keychain not readable right now */ }
  if (token) config.headers.authorization = `Bearer ${token}`;
  return config;
});

// A 401 logs the user out only when it really means "this login is no longer
// valid": the request carried the login key and the server rejected it
// (expired, password changed, account deleted). A request that went out
// WITHOUT a key (keychain unreadable while the phone is locked, a race at
// start-up) must never sign someone out. AuthContext registers the handler.
let onUnauthorized = null;
export const setOnUnauthorized = (fn) => { onUnauthorized = fn; };

// Sliding session: the server sends a fresh login key once the current one is
// a day old. Saved quietly; every request reads the key from storage.
let onRenewedToken = null;
export const setOnRenewedToken = (fn) => { onRenewedToken = fn; };

const sentKey = (config) => {
  const h = config?.headers;
  const auth = (typeof h?.get === 'function' && h.get('Authorization')) || h?.authorization || h?.Authorization;
  return typeof auth === 'string' && auth.startsWith('Bearer ') ? auth.slice(7) : '';
};

// currentKey = the key stored now. A 401 for an OLDER key (a request still in
// flight from before a sign-in or a renewal) must not end the current session.
export function shouldSignOut(err, currentKey) {
  if (err?.response?.status !== 401) return false;
  const url = err.config?.url || '';
  if (url.includes('/auth/login') || url.includes('/auth/register')) return false;
  const key = sentKey(err.config);
  return !!key && (!currentKey || key === currentKey);
}

// Only accept a renewal for the key that is still in use: a response that was
// in flight across a sign-out / sign-in must never hand account A's key to B.
const pickRenewed = async (res) => {
  const fresh = res?.headers?.['x-renewed-token'];
  if (typeof fresh !== 'string' || fresh.split('.').length !== 3) return;
  const sent = sentKey(res.config);
  let current = null;
  try { current = await storage.getItem('token'); } catch { return; }
  if (sent && current && sent === current) onRenewedToken?.(fresh, sent);
};

API.interceptors.response.use(
  async (res) => { await pickRenewed(res); return res; },
  async (err) => {
    if (err?.response?.status === 401) {
      let current = null;
      try { current = await storage.getItem('token'); } catch { /* unknown → compare skipped */ }
      if (shouldSignOut(err, current)) onUnauthorized?.();
    }
    return Promise.reject(err);
  }
);

export const _pickRenewed = pickRenewed;   // for tests

export default API;
