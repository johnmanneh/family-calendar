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
    // Same message to the same person within 10 min (double tap, retry) → send once
    const dup = await pool.query(
      `SELECT 1 FROM notifications
       WHERE user_id = $1 AND type = $2 AND title = $3 AND COALESCE(body, '') = $4
         AND created_at > NOW() - INTERVAL '10 minutes' LIMIT 1`,
      [userId, type, title, body || '']
    );
    if (dup.rows.length) return;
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
