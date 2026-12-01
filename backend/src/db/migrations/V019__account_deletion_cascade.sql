-- SEC-002 pass 2: account deletion leaves a clean slate.
-- Deleting a family now removes its events, members and groups with it, and
-- family_members gets the integrity rules it was missing.
-- Idempotent: every constraint is dropped (IF EXISTS) before it is re-added.

-- ── families → children: ON DELETE CASCADE ───────────────────────────────────
ALTER TABLE events DROP CONSTRAINT IF EXISTS events_family_id_fkey;
ALTER TABLE events
  ADD CONSTRAINT events_family_id_fkey
  FOREIGN KEY (family_id) REFERENCES families(id) ON DELETE CASCADE;

ALTER TABLE family_members DROP CONSTRAINT IF EXISTS family_members_family_id_fkey;
ALTER TABLE family_members
  ADD CONSTRAINT family_members_family_id_fkey
  FOREIGN KEY (family_id) REFERENCES families(id) ON DELETE CASCADE;

ALTER TABLE groups DROP CONSTRAINT IF EXISTS groups_family_id_fkey;
ALTER TABLE groups
  ADD CONSTRAINT groups_family_id_fkey
  FOREIGN KEY (family_id) REFERENCES families(id) ON DELETE CASCADE;

-- ── family_members: one row per (family, user) ───────────────────────────────
-- Keep the oldest row of each duplicate pair, then enforce uniqueness.
DELETE FROM family_members fm
 USING family_members keep
 WHERE fm.family_id = keep.family_id
   AND fm.user_id   = keep.user_id
   AND fm.id        > keep.id;

ALTER TABLE family_members DROP CONSTRAINT IF EXISTS family_members_family_id_user_id_key;
ALTER TABLE family_members
  ADD CONSTRAINT family_members_family_id_user_id_key UNIQUE (family_id, user_id);

CREATE INDEX IF NOT EXISTS family_members_family_id_idx ON family_members(family_id);
CREATE INDEX IF NOT EXISTS family_members_user_id_idx   ON family_members(user_id);

-- ── events.is_private: never NULL ────────────────────────────────────────────
UPDATE events SET is_private = false WHERE is_private IS NULL;
ALTER TABLE events ALTER COLUMN is_private SET DEFAULT false;
ALTER TABLE events ALTER COLUMN is_private SET NOT NULL;

-- ── family_members.circle_type: only 'inner' or 'outer' ──────────────────────
-- Normalise case/whitespace first; anything else falls back to the column
-- default ('inner') so the constraint can be added.
UPDATE family_members SET circle_type = LOWER(TRIM(circle_type))
 WHERE circle_type IS NOT NULL AND circle_type <> LOWER(TRIM(circle_type));
UPDATE family_members SET circle_type = 'inner'
 WHERE circle_type IS NOT NULL AND circle_type NOT IN ('inner', 'outer');

ALTER TABLE family_members DROP CONSTRAINT IF EXISTS family_members_circle_type_check;
ALTER TABLE family_members
  ADD CONSTRAINT family_members_circle_type_check CHECK (circle_type IN ('inner', 'outer'));
