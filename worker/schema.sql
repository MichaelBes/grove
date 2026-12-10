-- Grove database schema (Cloudflare D1 / SQLite). Safe to run more than once.

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  tz TEXT NOT NULL DEFAULT 'America/Chicago',
  garden_id TEXT,          -- legacy (1.0–1.3): one garden per person. Since 1.4 see garden_members.
  garden_joined_day TEXT,  -- legacy
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS users_garden ON users(garden_id);

CREATE TABLE IF NOT EXISTS gardens (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  invite_code TEXT NOT NULL UNIQUE,
  created_day TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

-- Who is in which garden (1.4+). A person can be in several gardens.
CREATE TABLE IF NOT EXISTS garden_members (
  garden_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'member',  -- owner | member (the owner can delete the garden)
  joined_day TEXT NOT NULL,             -- 'YYYY-MM-DD'
  joined_at INTEGER NOT NULL,
  PRIMARY KEY (garden_id, user_id)
);
CREATE INDEX IF NOT EXISTS garden_members_user ON garden_members(user_id);

CREATE TABLE IF NOT EXISTS habits (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  name TEXT NOT NULL,
  icon TEXT,
  preset_key TEXT,
  freq TEXT NOT NULL DEFAULT 'daily',   -- daily | weekdays | weekly1…weekly6 (times a week)
  due_time TEXT,                        -- 'HH:MM' in the user's time zone, or NULL for no reminder
  shared_key TEXT,                      -- same value on every member's copy of a shared habit
  garden_id TEXT,                       -- the garden a shared habit belongs to (NULL for personal habits)
  status TEXT NOT NULL DEFAULT 'active', -- active | pending (shared-habit invitation not yet accepted)
  invited_by TEXT,                      -- name of the person who invited them to a shared habit
  created_day TEXT NOT NULL,            -- 'YYYY-MM-DD'
  archived_day TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS habits_user ON habits(user_id);

CREATE TABLE IF NOT EXISTS checkins (
  habit_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  day TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (habit_id, day)
);
CREATE INDEX IF NOT EXISTS checkins_user ON checkins(user_id, day);

CREATE TABLE IF NOT EXISTS push_subs (
  endpoint TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS push_subs_user ON push_subs(user_id);

-- Extra sign-in sessions (computer, new phone) created from a one-time code.
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS sessions_user ON sessions(user_id);

-- One-time codes: transfer to another device, or admin-issued account recovery.
-- Only the SHA-256 hash of the code is stored.
CREATE TABLE IF NOT EXISTS recovery_codes (
  code_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  kind TEXT NOT NULL,                   -- transfer | admin
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);

-- Rate limits and once-a-day notifications (nudges, cheers, reminders).
CREATE TABLE IF NOT EXISTS events (
  user_id TEXT NOT NULL,
  day TEXT NOT NULL,
  kind TEXT NOT NULL,
  ref TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS events_lookup ON events(user_id, day, kind);
