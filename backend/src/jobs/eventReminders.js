const pool = require('../config/db');
const notifyUser = require('../utils/notifyUser');
const { _addStep: addStep } = require('../controllers/events/getAvailability');

/**
 * Event reminders, like a calendar app: "Dentist starts in 30 min · 14:00".
 *
 * events.reminder = minutes before the start (0 = at the start; NULL or
 * negative = none). Goes to the calendar owner (a child's parent for a child's
 * event) and everyone who accepted.
 * Recurring events are reminded for every occurrence. Each person gets each
 * occurrence once (event_reminders_sent). Reminders more than 10 min late
 * (server was down / just deployed) are dropped, never sent in a burst.
 */
const TZ = 'Europe/Zurich';
const LATE_MS = 10 * 60 * 1000;

function startsText(minutes) {
  if (!minutes) return 'starts now';
  if (minutes < 60) return `starts in ${minutes} min`;
  if (minutes < 1440) return `starts in ${Math.round(minutes / 60)} h`;
  return 'is tomorrow';
}
const hhmm = d => d.toLocaleTimeString('de-CH', { hour: '2-digit', minute: '2-digit', timeZone: TZ });

// The occurrence (if any) whose reminder time falls in (now - LATE, now]
function dueOccurrence(ev, now) {
  const rem = Number(ev.reminder) * 60000;
  let occ = new Date(ev.start_date);
  if (!ev.recurrence) {
    const at = occ.getTime() - rem;
    return at <= now && at > now - LATE_MS ? occ : null;
  }
  const until = ev.recurrence_end_date ? new Date(ev.recurrence_end_date).getTime() + 86400000 : Infinity;
  // Jump close to now for long-running daily/weekly series
  if (ev.recurrence === 'daily' || ev.recurrence === 'weekly') {
    const step = (ev.recurrence === 'daily' ? 1 : 7) * 86400000;
    const skip = Math.max(0, Math.floor((now + rem - occ.getTime()) / step) - 2);
    if (skip) occ = addStep(occ, ev.recurrence, TZ, skip);
  }
  for (let i = 0; i < 500 && occ && occ.getTime() < until; i++) {
    const at = occ.getTime() - rem;
    if (at > now) return null;
    if (at > now - LATE_MS) return occ;
    occ = addStep(occ, ev.recurrence, TZ);
  }
  return null;
}

async function runEventReminders(nowDate = new Date()) {
  const now = nowDate.getTime();
  // events.start_date is UTC stored without a zone (migration 030)
  const evs = await pool.query(
    `SELECT e.id, e.title, e.start_date, e.reminder, e.recurrence, e.recurrence_end_date,
            COALESCE(e.owner_id, e.created_by) AS owner
     FROM events e
     WHERE e.reminder IS NOT NULL AND e.reminder >= 0
       AND e.is_all_day IS NOT TRUE
       AND COALESCE(e.status, 'confirmed') <> 'cancelled'
       AND (
         (e.recurrence IS NULL
           AND e.start_date - make_interval(mins => e.reminder) <= (NOW() AT TIME ZONE 'UTC')
           AND e.start_date - make_interval(mins => e.reminder) > (NOW() AT TIME ZONE 'UTC') - INTERVAL '10 minutes')
         OR (e.recurrence IS NOT NULL
           AND e.start_date <= (NOW() AT TIME ZONE 'UTC') + make_interval(mins => e.reminder) + INTERVAL '1 minute'
           AND (e.recurrence_end_date IS NULL OR e.recurrence_end_date >= (NOW() AT TIME ZONE 'UTC') - INTERVAL '1 day'))
       )`
  );
  let sent = 0;
  for (const ev of evs.rows) {
    const occ = dueOccurrence(ev, now);
    if (!occ) continue;
    const people = await pool.query(
      `SELECT u.id FROM users u
       WHERE u.is_managed IS NOT TRUE AND (
         u.id = $1
         -- a child's event (child has no phone) → the parent managing the child
         OR u.id = (SELECT managed_by FROM users WHERE id = $1)
         OR u.id IN (SELECT user_id FROM event_attendees WHERE event_id = $2 AND status = 'accepted'))`,
      [ev.owner, ev.id]
    );
    for (const p of people.rows) {
      // Claim first: two servers (or two ticks) never send the same reminder
      const claim = await pool.query(
        `INSERT INTO event_reminders_sent (event_id, user_id, occurrence_at)
         VALUES ($1, $2, $3::timestamp) ON CONFLICT DO NOTHING RETURNING 1`,
        [ev.id, p.id, occ.toISOString()]
      );
      if (!claim.rowCount) continue;
      await notifyUser(p.id, 'event_reminder', 'Reminder',
        `${ev.title} ${startsText(Number(ev.reminder))} · ${hhmm(occ)}`, { eventId: ev.id });
      sent++;
    }
  }
  return sent;
}

function startEventReminders(intervalMs = 60 * 1000) {
  const tick = () => runEventReminders().catch(err => console.error('eventReminders error:', err.message));
  tick();
  return setInterval(tick, intervalMs);
}

module.exports = { runEventReminders, startEventReminders, startsText, dueOccurrence };
