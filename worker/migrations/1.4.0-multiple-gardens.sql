-- Grove 1.4.0: multiple gardens per person.
-- Run AFTER:  ALTER TABLE habits ADD COLUMN garden_id TEXT;   (see UPDATE_INSTRUCTIONS.md)
-- Safe to run more than once.

CREATE TABLE IF NOT EXISTS garden_members (
  garden_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'member',
  joined_day TEXT NOT NULL,
  joined_at INTEGER NOT NULL,
  PRIMARY KEY (garden_id, user_id)
);
CREATE INDEX IF NOT EXISTS garden_members_user ON garden_members(user_id);

-- Everyone's current garden becomes a membership.
INSERT OR IGNORE INTO garden_members (garden_id, user_id, role, joined_day, joined_at)
  SELECT u.garden_id, u.id, 'member', COALESCE(u.garden_joined_day, g.created_day), u.created_at
  FROM users u JOIN gardens g ON g.id = u.garden_id
  WHERE u.garden_id IS NOT NULL;

-- Each garden's longest-standing member becomes its owner (if it has none yet).
UPDATE garden_members SET role = 'owner'
  WHERE role = 'member'
    AND garden_id NOT IN (SELECT garden_id FROM garden_members WHERE role = 'owner')
    AND user_id = (SELECT gm2.user_id FROM garden_members gm2 WHERE gm2.garden_id = garden_members.garden_id ORDER BY gm2.joined_at, gm2.user_id LIMIT 1);

-- Shared habits remember which garden they belong to.
UPDATE habits SET garden_id = (SELECT u.garden_id FROM users u WHERE u.id = habits.user_id)
  WHERE shared_key IS NOT NULL AND garden_id IS NULL;

-- Gardens nobody is in any more are removed, so their invite codes stop working.
DELETE FROM gardens WHERE id NOT IN (SELECT DISTINCT garden_id FROM garden_members);
