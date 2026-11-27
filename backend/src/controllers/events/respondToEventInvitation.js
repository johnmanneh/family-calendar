const pool = require('../../config/db');
const notifyUser = require('../../utils/notifyUser');
const { successResponse, errorResponse } = require('../../utils/response/responseHandlers');

const respondToEventInvitation = async (req, res) => {
  const userId = req.user.id;
  const { id: eventId } = req.params;
  const { response } = req.body; // 'accepted' | 'denied'

  if (!['accepted', 'denied'].includes(response)) {
    return errorResponse(res, 400, 'response must be accepted or denied');
  }

  try {
    const invitation = await pool.query(
      `SELECT id FROM event_attendees WHERE event_id = $1 AND user_id = $2 AND status = 'pending'`,
      [eventId, userId]
    );

    if (invitation.rows.length === 0) {
      return errorResponse(res, 404, 'Pending invitation not found');
    }

    if (response === 'accepted') {
      await pool.query(
        `UPDATE event_attendees SET status = 'accepted' WHERE event_id = $1 AND user_id = $2`,
        [eventId, userId]
      );
    } else {
      // Denied — remember it (status 'declined') so the event stays out of their
      // calendar, even when it's a family event they'd otherwise see
      await pool.query(
        `UPDATE event_attendees SET status = 'declined' WHERE event_id = $1 AND user_id = $2`,
        [eventId, userId]
      );
    }

    // Tell whoever invited (owner/creator) — they used to never find out
    const info = await pool.query(
      `SELECT e.title, COALESCE(e.owner_id, e.created_by) AS organiser, e.created_by, u.first_name, u.last_name
       FROM events e, users u WHERE e.id = $1 AND u.id = $2`,
      [eventId, userId]
    );
    const ev = info.rows[0];
    if (ev) {
      const who = [ev.first_name, ev.last_name].filter(Boolean).join(' ') || 'Someone';
      const accepted = response === 'accepted';
      const targets = [...new Set([ev.organiser, ev.created_by].map(Number))].filter(id => id && id !== Number(userId));
      for (const uid of targets) {
        await notifyUser(uid, accepted ? 'event_accepted' : 'event_declined',
          accepted ? 'Invitation accepted' : 'Invitation declined',
          `${who} ${accepted ? 'is coming to' : "can't come to"}: ${ev.title}`,
          { eventId: Number(eventId) });
      }
    }

    return successResponse(res, 200, `Invitation ${response}`);
  } catch (error) {
    console.error('respondToEventInvitation error:', error.message);
    return errorResponse(res, 500, 'Server error');
  }
};

module.exports = respondToEventInvitation;
