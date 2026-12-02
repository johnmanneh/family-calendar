import React, { createContext, useState, useContext, useEffect, useRef } from 'react';
import storage from '../utils/storage';
import API, { setOnUnauthorized, setOnRenewedToken } from '../api/axios';
import { clearCache } from '../utils/cache';
import { registerPushToken } from '../utils/registerPushToken';

const AuthContext = createContext();
const PUSH_BINDING_KEY = 'devicePushBinding';
const USER_KEY = 'signedInUser';   // last known profile, so a bad network at start doesn't show the login screen
// Only what the app needs to start offline (SecureStore values should stay small)
const saveUser = (u) => {
  const { id, first_name, last_name, email, avatar_url, color } = u || {};
  return storage.setItem(USER_KEY, JSON.stringify({ id, first_name, last_name, email, avatar_url, color })).catch(() => {});
};
const readUser = async () => {
  try { const raw = await storage.getItem(USER_KEY); const u = raw ? JSON.parse(raw) : null; return u && u.id ? u : null; }
  catch { return null; }
};
const wait = (ms) => new Promise(r => setTimeout(r, ms));
const readBindings = async () => {
  const raw = await storage.getItem(PUSH_BINDING_KEY);
  const value = raw ? JSON.parse(raw) : [];
  return Array.isArray(value) ? value : [value];
};
const ownTokens = (binding) => (binding?.tokens || [binding?.token])
  .filter(value => typeof value === 'string' && value.length > 0);

export const AuthProvider = ({ children }) => {
  const [user, setUser] = useState(null);
  const [token, setToken] = useState(null);
  const [authLoading, setAuthLoading] = useState(true);
  const session = useRef(null);
  const generation = useRef(0);
  const registration = useRef(Promise.resolve());
  const credentialWrite = useRef(Promise.resolve());
  const loggingOut = useRef(false);
  const logoutTask = useRef(null);

  const startRegistration = (owner) => {
    registration.current = registerPushToken({
      isCurrent: () => session.current === owner && !loggingOut.current,
      // Save before sending: even a lost server response may have bound it.
      onToken: async (pushToken) => {
        const bindings = await readBindings();
        const previous = bindings.find(binding => binding.userId === owner.user.id);
        const tokens = [...new Set([...ownTokens(previous), pushToken])];
        await storage.setItem(PUSH_BINDING_KEY, JSON.stringify([
          ...bindings.filter(binding => binding.userId !== owner.user.id),
          { userId: owner.user.id, tokens },
        ]));
      },
    }).catch(() => {});
  };

  // Only clear a token this installation recorded for this account. A missing
  // record must never become an unconditional clear of another phone's token.
  const logout = () => {
    if (loggingOut.current) return logoutTask.current;
    loggingOut.current = true;
    generation.current += 1;
    const owner = session.current;
    session.current = null;
    logoutTask.current = (async () => {
      try {
        await credentialWrite.current.catch(() => {});
        await registration.current;
        const bindings = await readBindings();
        const binding = owner && bindings.find(item => item.userId === owner.user.id);
        if (binding) {
          for (const ownToken of ownTokens(binding)) {
            await API.put('/auth/push-token', { push_token: null, previous_push_token: ownToken });
          }
          const remaining = bindings.filter(item => item !== binding);
          if (remaining.length) await storage.setItem(PUSH_BINDING_KEY, JSON.stringify(remaining));
          else await storage.deleteItem(PUSH_BINDING_KEY);
        }
      } catch { /* Keep bookkeeping on failure so a later logout can retry. */ }
      try {
        setUser(null);
        setToken(null);
        await storage.deleteItem('token');
        await storage.deleteItem(USER_KEY).catch(() => {});
        await clearCache(); // next account on this phone starts clean
      } finally {
        loggingOut.current = false;
      }
    })();
    return logoutTask.current;
  };

  useEffect(() => {
    const restoreGeneration = generation.current;
    const restoreUser = async () => {
      try {
        const savedToken = await storage.getItem('token');
        if (generation.current !== restoreGeneration) return;
        if (savedToken) {
          setToken(savedToken);
          // Older installs stored the key "only while unlocked". Updating a
          // keychain item keeps its old access class, so re-create it once.
          storage.migrateItem?.('token', savedToken)?.catch?.(() => {});
          // A bad connection or a server restart at start-up is not a sign-out:
          // try a few times, then carry on with the last known profile.
          let res = null, lastErr = null;
          for (let attempt = 0; attempt < 3 && !res; attempt++) {
            try { res = await API.get('/auth/me'); }
            catch (e) {
              lastErr = e;
              const st = e.response?.status;
              if (st === 401 || st === 404) throw e;
              if (generation.current !== restoreGeneration) return;
              if (attempt < 2) await wait(1500 * (attempt + 1));
              if (generation.current !== restoreGeneration) return;
            }
          }
          if (generation.current !== restoreGeneration) return;
          const me = res ? res.data.user : await readUser();
          if (!me) throw lastErr || new Error('offline');
          if (res) saveUser(me);
          const owner = { user: me, token: savedToken };
          session.current = owner;
          setUser(owner.user);
          startRegistration(owner);
        }
      } catch (err) {
        if (generation.current !== restoreGeneration) return;
        const status = err.response?.status;
        if (status === 401 || status === 404) {
          // Unregister the push token for this device before dropping credentials,
          // same as the full logout path — prevents stale tokens receiving pushes.
          try {
            const savedToken = await storage.getItem('token');
            if (savedToken) {
              const bindings = await readBindings();
              // We don't have a full user object yet — match by any binding that
              // used this token value.
              for (const binding of bindings) {
                if (ownTokens(binding).length > 0) {
                  for (const pushToken of ownTokens(binding)) {
                    await API.put('/auth/push-token', { push_token: null, previous_push_token: pushToken });
                  }
                }
              }
              await storage.deleteItem(PUSH_BINDING_KEY);
            }
          } catch { /* best-effort */ }
          await storage.deleteItem('token');
          await storage.deleteItem(USER_KEY).catch(() => {});
          await clearCache();
          setToken(null);
        }
        // Any other error (offline, server down) keeps the saved key: the
        // next start signs in by itself instead of asking for the password.
        else setToken(null);
      } finally {
        setAuthLoading(false);
      }
    };
    restoreUser();
  }, []);

  const login = async (userData, userToken) => {
    if (loggingOut.current) await logoutTask.current;
    if (session.current) await logout();
    generation.current += 1;
    const owner = { user: userData, token: userToken };
    session.current = owner;
    setUser(userData);
    setToken(userToken);
    credentialWrite.current = storage.setItem('token', userToken);
    await credentialWrite.current;
    saveUser(userData);
    if (session.current === owner && !loggingOut.current) startRegistration(owner);
  };

  useEffect(() => {
    setOnUnauthorized(() => { logout(); });
    // Fresh 7-day key from the server (sliding session): store it for the
    // current session only. React state isn't touched, so nothing reloads.
    setOnRenewedToken((fresh, replacedKey) => {
      const owner = session.current;
      // Only renew the key this session is actually using
      if (!owner || loggingOut.current || owner.token !== replacedKey) return;
      owner.token = fresh;
      credentialWrite.current = credentialWrite.current.catch(() => {})
        .then(() => (session.current === owner && !loggingOut.current ? storage.setItem('token', fresh) : null))
        .catch(() => {});
    });
    return () => { setOnUnauthorized(null); setOnRenewedToken(null); };
  }, []);

  return (
    <AuthContext.Provider value={{ user, token, authLoading, login, logout }}>
      {children}
    </AuthContext.Provider>
  );
};
export const useAuth = () => useContext(AuthContext);
export default AuthContext;
