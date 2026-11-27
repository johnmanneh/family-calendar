-- Event reminders ("Dentist starts in 30 min").
--   events.reminder = minutes before the start; NULL or negative = no reminder.
-- One row per person per occurrence once sent, so recurring events are
-- reminded every time and nothing is ever sent twice.
CREATE TABLE IF NOT EXISTS event_reminders_sent (
  event_id      INTEGER   NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  user_id       INTEGER   NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  occurrence_at TIMESTAMP NOT NULL,
  sent_at       TIMESTAMP NOT NULL DEFAULT (NOW() AT TIME ZONE 'UTC'),
  PRIMARY KEY (event_id, user_id, occurrence_at)
);
