const pool = require('../config/db');
const insertNotification = require('./insertNotification');
const sendPush = require('./sendPush');
const { sendToUser } = require('./sseClients');

/**
 * notifyUser — one call for everything a user should get when something
 * happens to them: an inbox row, a phone push, and a live "notification"
 * ping so open apps refresh their bell straight away.
 *
 * Never throws — a failed notification must not break the request.
 */
async function notifyUser(userId, type, title, body = '', data = {}, opts = {}) {
  try {
    // Double tap / retry: the newest notification this person got about the
    // same thing (same data, last 2 min) is this exact message → send once.
    // Only the newest one counts, and data must match, so a new pickup / task /
    // invite with the same wording, or an answer that changed back, still goes out.
    const last = await pool.query(
      `SELECT type, title, COALESCE(body, '') AS body FROM notifications
       WHERE user_id = $1 AND data = $2::jsonb
         AND created_at > NOW() - INTERVAL '2 minutes'
       ORDER BY id DESC LIMIT 1`,
      [userId, JSON.stringify(data || {})]
    );
    const prev = last.rows[0];
    if (prev && prev.type === type && prev.title === title && prev.body === (body || '')) return;
    await insertNotification(userId, type, title, body, data);
    sendToUser(userId, 'notification', { type, ...data });

    const tok = await pool.query('SELECT push_token FROM users WHERE id = $1', [userId]);
    const token = tok.rows[0]?.push_token;
    if (token) {
      // Red number on the app icon = unread notifications (includes this one)
      const unread = await pool.query(
        'SELECT COUNT(*)::int AS n FROM notifications WHERE user_id = $1 AND is_read = false', [userId]);
      sendPush(token, title, body, { type, ...data }, { ...opts, badge: unread.rows[0]?.n ?? undefined });
    }
  } catch (err) {
    console.error('notifyUser error:', err.message);
  }
}

module.exports = notifyUser;
