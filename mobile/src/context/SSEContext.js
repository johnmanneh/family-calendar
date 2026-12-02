import React, { createContext, useContext, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import EventSource from 'react-native-sse';
import { useAuth } from './AuthContext';
import API from '../api/axios';
import { BASE_URL } from '../api/axios';
import storage from '../utils/storage';

// ─── Context ─────────────────────────────────────────────────────────────────
// Exposes tick counters. Any screen can watch these with useEffect to know
// when to re-fetch — no custom event bus, no polling needed.
//
//   eventTick   — increments on every event_update from the server
//   taskTick    — increments on every task_update from the server
//   lastChatMsg — the most recent chat_message payload (null until first message)

const SSEContext = createContext({ eventTick: 0, taskTick: 0, notifTick: 0, lastChatMsg: null });

export const SSEProvider = ({ children }) => {
  const { token, logout } = useAuth();
  const esRef      = useRef(null);   // holds the active EventSource
  const tokenRef   = useRef(token);  // always-current token for AppState handler
  const appState   = useRef(AppState.currentState);

  const [eventTick,   setEventTick]   = useState(0);
  const [taskTick,    setTaskTick]    = useState(0);
  const [notifTick,   setNotifTick]   = useState(0);
  const [lastChatMsg, setLastChatMsg] = useState(null);

  // Keep tokenRef in sync so the AppState callback always uses the latest token.
  useEffect(() => { tokenRef.current = token; }, [token]);

  // Keep logoutRef in sync so the AppState callback can call it without stale closure
  const logoutRef = useRef(logout);
  useEffect(() => { logoutRef.current = logout; }, [logout]);

  // ── Close the connection cleanly ──────────────────────────────────────────
  const disconnect = () => {
    attempt.current += 1;
    if (stableTimer.current) { clearTimeout(stableTimer.current); stableTimer.current = null; }
    if (esRef.current) {
      esRef.current.removeAllEventListeners();
      esRef.current.close();
      esRef.current = null;
    }
  };

  // ── Fetch a one-time SSE ticket from the server ───────────────────────────
  // The JWT is sent only in the Authorization header here — never in a URL.
  // Returns the ticket string, or null if the request fails.
  // Goes through the normal API client: it attaches the CURRENT key (also a
  // renewed one) and decides about sign-out itself — only for a key the server
  // really rejected. Live updates never sign anyone out on their own.
  const fetchTicket = async () => {
    try {
      const res = await API.post('/stream/ticket');
      return res.data?.ticket || res.data?.data?.ticket || null;
    } catch {
      return null;
    }
  };

  // Try again later (server restarting, network change, ticket too old)
  // 'unknown' at cold start counts as here; only background/inactive is away
  const isAway = () => /background|inactive/.test(appState.current || '');
  const retryTimer = useRef(null);
  const retries = useRef(0);
  const attempt = useRef(0);        // bumped on every connect/disconnect: stale connects bail out
  const stableTimer = useRef(null); // backoff resets only after the stream stayed up a while
  const scheduleReconnect = () => {
    if (retryTimer.current || !tokenRef.current || isAway()) return;
    const delay = Math.min(60000, 3000 * 2 ** retries.current);   // 3s, 6s, 12s … max 1 min
    retries.current += 1;
    retryTimer.current = setTimeout(() => {
      retryTimer.current = null;
      if (tokenRef.current && !isAway()) connect(tokenRef.current);
    }, delay);
  };

  // ── Open a new SSE connection ─────────────────────────────────────────────
  const connect = async (currentToken) => {
    if (!currentToken) return;

    // Close any existing connection first
    disconnect();

    const myAttempt = ++attempt.current;
    const ticket = await fetchTicket();
    // Something else connected/disconnected meanwhile, or the app went to the
    // background / signed out → don't open a second (orphan) stream
    if (myAttempt !== attempt.current || !tokenRef.current || isAway()) return;
    if (!ticket) { scheduleReconnect(); return; }

    // pollingInterval: 0 disables react-native-sse's built-in auto-reconnect —
    // we manage reconnects manually (foreground restore, error handler).
    const es = new EventSource(`${BASE_URL}/stream?ticket=${ticket}`, {
      pollingInterval: 0,
    });

    es.addEventListener('event_update', () => {
      setEventTick(t => t + 1);
    });

    es.addEventListener('task_update', () => {
      setTaskTick(t => t + 1);
    });

    // Personal: a new notification landed for this user (invite, group share…)
    es.addEventListener('notification', () => {
      setNotifTick(t => t + 1);
    });

    es.addEventListener('chat_message', (e) => {
      try {
        const msg = JSON.parse(e.data);
        setLastChatMsg(msg);
      } catch { /* silent */ }
    });

    es.addEventListener('open', () => {
      if (stableTimer.current) clearTimeout(stableTimer.current);
      stableTimer.current = setTimeout(() => { retries.current = 0; }, 30000);
    });

    es.addEventListener('error', (e) => {
      console.log('[SSE] error:', e?.xhrStatus ?? e?.type);
      // 401 here only means the one-time stream ticket wasn't accepted (server
      // restarted, ticket too old) — NOT that the login is invalid. Never sign
      // out from here: reconnect with a fresh ticket instead. A really invalid
      // login is caught by the ticket request above (normal API client).
      // 403 = signed in but not in a family yet → just stop live updates.
      if (esRef.current !== es) { es.removeAllEventListeners(); es.close(); return; }   // an old stream
      if (e?.xhrStatus === 403) { disconnect(); return; }
      disconnect();
      scheduleReconnect();
    });

    esRef.current = es;
  };

  // ── Connect / disconnect when token changes (login / logout) ─────────────
  const cancelRetry = () => {
    if (retryTimer.current) { clearTimeout(retryTimer.current); retryTimer.current = null; }
    retries.current = 0;
  };

  useEffect(() => {
    cancelRetry();
    if (token) {
      connect(token);
    } else {
      disconnect();
    }
    return () => { cancelRetry(); disconnect(); }; // cleanup on unmount
  }, [token]); // eslint-disable-line react-hooks/exhaustive-deps

  // ── Reconnect when the app comes back to the foreground ───────────────────
  // On iOS/Android, the OS can close the TCP connection while the app is
  // backgrounded. We reconnect so updates are instant the moment the user
  // returns to the app.  Each reconnect fetches a fresh ticket — the old one
  // was single-use and is already consumed.
  useEffect(() => {
    const sub = AppState.addEventListener('change', nextState => {
      const wasBackground = appState.current.match(/inactive|background/);
      const isActive      = nextState === 'active';
      const isBackground  = nextState.match(/inactive|background/);

      if (wasBackground && isActive) {
        // App came to foreground — reconnect with a new ticket
        appState.current = nextState;
        cancelRetry();
        connect(tokenRef.current);
      } else if (isBackground) {
        // App went to background — disconnect to save battery / connections
        cancelRetry();
        disconnect();
      }

      appState.current = nextState;
    });

    return () => sub.remove();
  }, []); // runs once — uses tokenRef/logoutRef so it always reads the latest values

  return (
    <SSEContext.Provider value={{ eventTick, taskTick, notifTick, lastChatMsg }}>
      {children}
    </SSEContext.Provider>
  );
};

export const useSSE = () => useContext(SSEContext);
