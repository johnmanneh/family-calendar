const pool = require('../../config/db');
const { revokeUser } = require('../../utils/sseClients');
const { deleteAvatar } = require('../../utils/avatarStore');
const { successResponse, errorResponse } = require('../../utils/response/responseHandlers');

// Remove a family that has no adults left, with everything that lives in it.
// Tasks go first: tasks.event_id is ON DELETE SET NULL, so deleting the
// events alone would leave the family's tasks behind as standalone tasks.
const deleteFamily = async (client, familyId) => {
  await client.query(
    'DELETE FROM tasks WHERE family_id = $1 OR event_id IN (SELECT id FROM events WHERE family_id = $1)',
    [familyId]
  );
  await client.query('DELETE FROM events WHERE family_id = $1', [familyId]);
  await client.query('DELETE FROM groups WHERE family_id = $1', [familyId]);
  await client.query('DELETE FROM calendar_permissions WHERE family_id = $1', [familyId]);
  await client.query('DELETE FROM messages WHERE family_id = $1', [familyId]);
  await client.query('DELETE FROM family_members WHERE family_id = $1', [familyId]);
  await client.query('DELETE FROM families WHERE id = $1', [familyId]);
};

const deleteAccount = async (req, res) => {
  const userId = req.user.id;
  const client = await pool.connect();

  try {
    await client.query('BEGIN');

    // ── What the user belongs to, before anything is removed ─────────────────
    const { rows: familyRows } = await client.query(
      'SELECT family_id FROM family_members WHERE user_id = $1',
      [userId]
    );
    const familyIds = [...new Set(familyRows.map(r => Number(r.family_id)))];

    // Children who might end up with no family: the user's own managed
    // children plus every child in the user's families.
    const { rows: childRows } = await client.query(
      `SELECT DISTINCT u.id AS child_id
         FROM users u
         LEFT JOIN family_members fm ON fm.user_id = u.id
        WHERE u.is_managed = true
          AND (u.managed_by = $1 OR fm.family_id = ANY($2::int[]))`,
      [userId, familyIds]
    );
    const childIds = childRows.map(r => Number(r.child_id));

    // ── Remove the user's personal rows ──────────────────────────────────────
    await client.query('DELETE FROM event_attendees  WHERE user_id = $1', [userId]);
    await client.query(
      'DELETE FROM group_invitations WHERE user_id = $1 OR invited_by = $1',
      [userId]
    );
    await client.query('DELETE FROM group_members    WHERE user_id = $1', [userId]);
    await client.query('DELETE FROM family_members   WHERE user_id = $1', [userId]);
    await client.query('DELETE FROM notifications    WHERE user_id = $1', [userId]);
    await client.query('DELETE FROM messages         WHERE user_id = $1', [userId]);

    // ── Each family: keep it for the remaining adults, or delete it ──────────
    for (const familyId of familyIds) {
      const { rows } = await client.query(
        `SELECT COUNT(*)::int AS adults,
                (ARRAY_AGG(u.id ORDER BY fm.id))[1] AS heir
           FROM family_members fm
           JOIN users u ON u.id = fm.user_id
          WHERE fm.family_id = $1 AND u.is_managed = false`,
        [familyId]
      );
      const adults = Number(rows[0]?.adults) || 0;

      if (adults > 0 && rows[0].heir != null) {
        // Children belong to the family: hand them to an adult who stays.
        await client.query(
          `UPDATE users SET managed_by = $1
            WHERE managed_by = $2 AND is_managed = true
              AND id IN (SELECT user_id FROM family_members WHERE family_id = $3)`,
          [Number(rows[0].heir), userId, familyId]
        );

        // Never leave a kept family without an admin: if the user was the
        // last one, promote the earliest-joined remaining adult (never a child).
        const { rows: admins } = await client.query(
          `SELECT 1 FROM family_members fm JOIN users u ON u.id = fm.user_id
            WHERE fm.family_id = $1 AND u.is_managed = false AND fm.role IN ('admin','owner') LIMIT 1`,
          [familyId]
        );
        if (admins.length === 0) {
          await client.query(
            `UPDATE family_members SET role = 'admin'
              WHERE id = (SELECT fm.id FROM family_members fm JOIN users u ON u.id = fm.user_id
                           WHERE fm.family_id = $1 AND u.is_managed = false
                           ORDER BY fm.joined_at ASC, fm.id ASC LIMIT 1)`,
            [familyId]
          );
        }
      } else {
        await deleteFamily(client, familyId);
      }
    }

    // Any child still pointing at the user has no adult to take over.
    await client.query(
      'UPDATE users SET managed_by = NULL WHERE managed_by = $1',
      [userId]
    );

    // ── Children left with no family at all are deleted ──────────────────────
    let orphanIds = [];
    if (childIds.length > 0) {
      const { rows: orphanRows } = await client.query(
        `SELECT u.id AS orphan_id
           FROM users u
          WHERE u.id = ANY($1::int[]) AND u.is_managed = true
            AND NOT EXISTS (SELECT 1 FROM family_members fm WHERE fm.user_id = u.id)`,
        [childIds]
      );
      orphanIds = orphanRows.map(r => Number(r.orphan_id));

      if (orphanIds.length > 0) {
        // Clear references without ON DELETE CASCADE before deleting the rows
        await client.query('DELETE FROM group_invitations WHERE user_id = ANY($1::int[]) OR invited_by = ANY($1::int[])', [orphanIds]);
        await client.query('DELETE FROM group_members     WHERE user_id = ANY($1::int[])', [orphanIds]);
        await client.query('UPDATE events SET created_by = NULL WHERE created_by = ANY($1::int[])', [orphanIds]);
        await client.query('UPDATE events SET updated_by = NULL WHERE updated_by = ANY($1::int[])', [orphanIds]);
        await client.query('UPDATE tasks  SET created_by = NULL WHERE created_by = ANY($1::int[])', [orphanIds]);
        await client.query('UPDATE tasks  SET last_counter_by = NULL WHERE last_counter_by = ANY($1::int[])', [orphanIds]);
        await client.query('DELETE FROM users WHERE id = ANY($1::int[]) AND is_managed = true', [orphanIds]);
      }
    }

    // ── Standalone tasks the user created ────────────────────────────────────
    // Must run before created_by is nulled below, or nothing would match.
    await client.query(
      'DELETE FROM tasks WHERE created_by = $1 AND event_id IS NULL',
      [userId]
    );

    // ── Surviving content: keep it, just clear the user's references ─────────
    await client.query('UPDATE events   SET created_by = NULL WHERE created_by = $1', [userId]);
    await client.query('UPDATE events   SET updated_by = NULL WHERE updated_by = $1', [userId]);
    await client.query('UPDATE families SET created_by = NULL WHERE created_by = $1', [userId]);
    await client.query('UPDATE groups   SET created_by = NULL WHERE created_by = $1', [userId]);
    await client.query('UPDATE tasks    SET created_by = NULL WHERE created_by = $1', [userId]);
    await client.query('UPDATE tasks    SET assigned_to = NULL WHERE assigned_to = $1', [userId]);
    await client.query(
      'UPDATE tasks SET last_counter_by = NULL WHERE last_counter_by = $1',
      [userId]
    );

    // ── Delete the user account ───────────────────────────────────────────────
    await client.query('DELETE FROM users WHERE id = $1', [userId]);

    await client.query('COMMIT');

    // Revoke SSE after the transaction succeeds (outside the transaction —
    // this is an in-process side effect, not a DB write)
    revokeUser(userId);

    // Best-effort Cloudinary cleanup for the user and every deleted child.
    // The account is already gone, so a failure here must not fail the request.
    await Promise.allSettled([userId, ...orphanIds].map(id => deleteAvatar(id)));

    return successResponse(res, 200, 'Account deleted');
  } catch (error) {
    await client.query('ROLLBACK');
    console.error('deleteAccount error:', error.message);
    return errorResponse(res, 500, 'Server error');
  } finally {
    client.release();
  }
};

module.exports = deleteAccount;
