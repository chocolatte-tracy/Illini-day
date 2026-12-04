CREATE TABLE IF NOT EXISTS couple_calendar (
  id TEXT PRIMARY KEY NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS couple_member (
  user_id TEXT PRIMARY KEY NOT NULL,
  calendar_id TEXT NOT NULL REFERENCES couple_calendar(id) ON DELETE CASCADE,
  email TEXT NOT NULL,
  role TEXT NOT NULL CHECK(role IN ('owner','editor','viewer')),
  categories_json TEXT NOT NULL DEFAULT '[]',
  version INTEGER NOT NULL DEFAULT 1,
  joined_invite TEXT
);
CREATE INDEX IF NOT EXISTS couple_member_calendar ON couple_member(calendar_id);
CREATE UNIQUE INDEX IF NOT EXISTS couple_one_owner ON couple_member(calendar_id) WHERE role = 'owner';
CREATE TRIGGER IF NOT EXISTS couple_two_members BEFORE INSERT ON couple_member
WHEN (SELECT COUNT(*) FROM couple_member WHERE calendar_id = NEW.calendar_id) >= 2
BEGIN SELECT RAISE(ABORT, 'Calendar already has two members'); END;
CREATE TABLE IF NOT EXISTS couple_invite (
  token_hash TEXT PRIMARY KEY NOT NULL,
  calendar_id TEXT NOT NULL UNIQUE REFERENCES couple_calendar(id) ON DELETE CASCADE,
  email TEXT NOT NULL,
  role TEXT NOT NULL CHECK(role IN ('editor','viewer')),
  expires_at INTEGER NOT NULL,
  used_by TEXT
);
CREATE TABLE IF NOT EXISTS couple_event (
  id TEXT PRIMARY KEY NOT NULL,
  calendar_id TEXT NOT NULL REFERENCES couple_calendar(id) ON DELETE CASCADE,
  event_json TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS couple_event_calendar ON couple_event(calendar_id);
