# Grove — update instructions (for an AI assistant)

This file brings an existing Grove deployment up to the version in this package. **Latest version: 1.5.0.**

Work through it top to bottom:

1. **Step 0** checks that the original setup (version 1.0.0, from `DEPLOY_INSTRUCTIONS.md`) is fully done, and fixes anything missing.
2. **Then apply each update in order**, skipping any that are already live. Each update says how to tell.

Never redo a step whose check already passes. If nothing is deployed yet at all, follow `DEPLOY_INSTRUCTIONS.md` instead: this package already contains the latest version, so you can skip every update below afterwards.

The ground rules from `DEPLOY_INSTRUCTIONS.md` still apply: touch only Grove's own resources (`michaelbes/grove`, worker `grove-api`, database `grove-db`), never commit the private VAPID key, and ask Michael before anything that costs money or that you'd have to delete.

---

## Two files you must never overwrite

The zip contains **placeholder** copies of these two files. The live repo has the real values. When copying files from the zip into the repo, **always skip them**:

| File | Holds | Placeholder in the zip |
|---|---|---|
| `docs/config.js` | The live API address | `REPLACE_WITH_WORKER_URL` |
| `worker/wrangler.toml` | Database id, VAPID public key, allowed sites | `REPLACE_WITH_…` |

After copying, `git diff docs/config.js worker/wrangler.toml` must show **no changes**. If it does, run `git checkout -- docs/config.js worker/wrangler.toml` to restore them.

---

## Find out what's live

Replace `API` with the Worker address (it's in `docs/config.js` in the repo):
```bash
curl -s https://API/api/health
# 1.0.0 → {"ok":true,"app":"grove-api"}                     (no "version")
# 1.1.0 → {"ok":true,"app":"grove-api","version":"1.1.0"}

curl -s https://michaelbes.github.io/grove/version.json
# 1.0.0 → 404 page
# 1.1.0 → {"version":"1.1.0"}
```

---

## Step 0 — Check the original setup (1.0.0)

Run each check. If one fails, do the section of `DEPLOY_INSTRUCTIONS.md` named in the last column, then come back.

| # | Check | Pass looks like | If it fails, do |
|---|---|---|---|
| 0.1 | `gh repo view michaelbes/grove` | Repo exists | Section C1, C3 |
| 0.2 | `curl -s -o /dev/null -w "%{http_code}" https://michaelbes.github.io/grove/` | `200` | Section C4 |
| 0.3 | `curl -s https://michaelbes.github.io/grove/config.js` | Shows a real `https://grove-api…workers.dev` URL, not `REPLACE_…` | Section C2, then push |
| 0.4 | `curl -s https://API/api/health` | `"ok":true` | Section B1–B5 |
| 0.5 | In `worker/`: `npx wrangler d1 execute grove-db --remote --command "SELECT name FROM sqlite_master WHERE type='table'"` | Lists `users, gardens, habits, checkins, push_subs, events` | Section B3 |
| 0.6 | `curl -s https://API/api/config` | `vapidPublicKey` is a long string, not `null` | Section B4, then redeploy |
| 0.7 | In `worker/`: `npx wrangler secret list` | Includes `VAPID_PRIVATE_KEY` | Section B5 (secret step). Use the **same** key pair Michael already has if one exists. Only generate new keys if none were ever created. |
| 0.8 | `curl -s -D - -o /dev/null -H "Origin: https://michaelbes.github.io" https://API/api/health \| grep -i access-control-allow-origin` | `https://michaelbes.github.io` | Section B5 (`ALLOWED_ORIGINS`), redeploy |

When all eight pass, 1.0.0 is complete. Continue to the updates.

---

## Update 1.5.0 — Share existing habits, solo garden view (December 2026)

**Already done if** `/api/health` shows `"version":"1.5.0"` **and** `version.json` shows `1.5.0`.

**This update includes 1.4.0.** If 1.4.0 isn't live yet (health shows 1.3.0):
1. Do **only the "Database migration" part** of the 1.4.0 section below (the `ALTER TABLE` and the migration file, plus the owner check).
2. Then come back and apply 1.5.0's files. Don't copy 1.4.0's files separately: this zip already contains them.

**What changes:**
- **Share an existing habit:** You → Your habits shows **Share** next to each personal habit (when you're in at least one garden).
  - Pick the garden (or confirm, if you're in only one). The habit keeps all its history, and everyone in that garden gets an invitation, the same as a newly shared habit.
  - Shared habits show "shared with <garden>" and a **Stop sharing** button, which turns them back into personal habits. Friends who joined keep their own copies.
  - New API routes: `POST /api/habits/:id/share` with `{ gardenId }`, and `POST /api/habits/:id/unshare`.
- **Solo garden:** someone who isn't in any garden now sees the forest with just their own tree, which they can tap for today's habits. It shows a "Grow with friends" card with **Start or join a garden** instead of an empty page.

**No database change** beyond 1.4.0's. No new secrets.

**Files in this update** (copy over the repo's copies; they include all of 1.4.0's changes):

| File | Change |
|---|---|
| `worker/src/index.js` | Share/unshare routes; `VERSION = '1.5.0'` (plus everything from 1.4.0) |
| `worker/schema.sql`, `worker/migrations/1.4.0-multiple-gardens.sql` | From 1.4.0 (unchanged) |
| `docs/app.js` | Share / Stop sharing in Your habits; solo garden view (plus 1.4.0) |
| `docs/styles.css` | From 1.4.0 (unchanged since) |
| `docs/index.html`, `docs/sw.js` | `?v=8`, cache `grove-v8` |
| `docs/version.json` | `1.5.0` |
| `CHANGELOG.md`, `UPDATE_INSTRUCTIONS.md` | New entries |

**Before copying:** check `git log -1`. If there are commits newer than "Grove 1.3.0…" that touch these files, merge by hand instead of overwriting, and use the next unused version numbers.

**Steps:**
1. If 1.4.0's migration hasn't been run, run it first (see above).
2. `cd worker && npx wrangler deploy`, then `curl -s https://API/api/health` should show `"version":"1.5.0"`.
3. Commit (`Grove 1.5.0: share existing habits, solo garden view` — mention "includes 1.4.0" if 1.4.0 wasn't committed) and push. Then `version.json` should show `1.5.0`.
4. Test:
   - With a test account in **no** garden: the Garden tab shows the forest with one tree labelled "You" and a "Grow with friends" card. Tapping the tree opens today's habits.
   - In a garden: You → Your habits → **Share** on a personal habit → **Share habit**. It now says "shared with <garden>". A second account in that garden sees the invitation. **Stop sharing** turns it back.
   - Plus 1.4.0's tests, if 1.4.0 is part of this deploy.
5. **Tell Michael:**
   > Grove 1.5.0 is live: you can share a habit you already have (You → Your habits → Share), and if you're not in a garden yet, the Garden tab shows your own tree. Close and reopen the app to update.

**Not changing:** secrets, `docs/config.js`, `worker/wrangler.toml`.

---

## Update 1.4.0 — Multiple gardens, delete a garden, header fix (December 2026)

**Already done if** `/api/health` shows `"version":"1.4.0"` **and** `version.json` shows `1.4.0`.

**What changes:**
- **Multiple gardens:** a person can be in up to 5 gardens.
  - The Garden tab shows a row of chips to switch gardens, plus **+ Garden** to start or join another.
  - Each garden has its own shared tree and shared habits. Your personal tree is the same everywhere.
  - Memberships move from `users.garden_id` (now unused, left in place) to a new `garden_members` table, with a role: `owner` or `member`.
- **Leave / delete:** You tab → **Your gardens** lists every garden with **Leave**. The owner (whoever started it) also gets **Delete garden**, which requires typing the garden name.
  - Leaving or deleting never removes anyone's habits: shared habits from that garden become personal habits, and unanswered invitations from it are dropped.
  - A garden with nobody left is deleted automatically, so its invite code stops working.
  - If the owner leaves, the longest-standing member becomes owner.
- **Sharing a habit:** in Add habit → Custom, **Share with a garden** now asks *which* garden when you're in more than one. Shared habits store their garden in a new `habits.garden_id` column.
- **Header fix:** the garden name, "days together" and the garden chips sit on the app's light background, and the forest is a rounded card below them. This removes the dark-blue haze under the iPhone status bar at night.
- The app sends the selected garden as `?g=<garden id>` on API calls. No CORS change is needed.

**Database migration — required, run BEFORE deploying the Worker** (from `worker/`):
1. Add the column. If it says "duplicate column name", it's already there; carry on:
   ```bash
   npx wrangler d1 execute grove-db --remote --command "ALTER TABLE habits ADD COLUMN garden_id TEXT"
   ```
2. Run the migration file (safe to run more than once):
   ```bash
   npx wrangler d1 execute grove-db --remote --file=migrations/1.4.0-multiple-gardens.sql
   ```
   This creates `garden_members` and copies everyone's current garden into it. The garden's longest-standing member becomes its owner. It also tags existing shared habits with their garden and removes gardens nobody is in.
3. Check:
   ```bash
   npx wrangler d1 execute grove-db --remote --command "SELECT g.name, gm.role, u.name AS person FROM garden_members gm JOIN gardens g ON g.id = gm.garden_id JOIN users u ON u.id = gm.user_id ORDER BY g.name, gm.joined_at"
   ```
   Everyone who was in a garden should be listed, with one `owner` per garden. If the wrong person is owner (Michael should own the garden he started), fix it:
   ```bash
   npx wrangler d1 execute grove-db --remote --command "UPDATE garden_members SET role = CASE WHEN user_id = (SELECT id FROM users WHERE name = 'Michael' LIMIT 1) THEN 'owner' ELSE 'member' END WHERE garden_id = (SELECT id FROM gardens WHERE name = 'GARDEN NAME')"
   ```

**Files in this update** (copy over the repo's copies):

| File | Change |
|---|---|
| `worker/src/index.js` | Garden membership through `garden_members`; `/api/garden/create`, `join`, `leave` (now takes `gardenId`) and new `/api/garden/delete`; shared habits per garden; `gardens` list in the state; `VERSION = '1.4.0'` |
| `worker/schema.sql` | `garden_members` table and `habits.garden_id` column (for fresh installs) |
| `worker/migrations/1.4.0-multiple-gardens.sql` | **New**: the migration above |
| `docs/app.js` | Garden chips and switching, light garden header, Add-a-garden page, Your gardens (leave/delete), choose garden when sharing |
| `docs/styles.css` | New rules at the end |
| `docs/index.html`, `docs/sw.js` | `?v=7`, cache `grove-v7` |
| `docs/version.json` | `1.4.0` |
| `CHANGELOG.md`, `UPDATE_INSTRUCTIONS.md` | New entries |

**Before copying:** check `git log -1`. If there are commits newer than "Grove 1.3.0…" that touch these files, merge by hand instead of overwriting, and use the next unused version numbers.

**Steps (in this order):**
1. Run the migration above.
2. `cd worker && npx wrangler deploy`, then `curl -s https://API/api/health` should show `"version":"1.4.0"`. The new API needs the migration first: without `garden_members` it fails.
3. Commit (`Grove 1.4.0: multiple gardens, delete garden, header fix`) and push. Then `version.json` should show `1.4.0`.
4. Test:
   - Garden tab: chips show the current garden. Tap **+ Garden**, start a test garden: a second chip appears and switching between them changes the forest.
   - Add habit → Custom → turn on **Share with a garden**: a **Which garden** picker appears.
   - You → Your gardens → **Delete garden** on the test garden: type its name. It disappears, and the habit you shared there now shows as a normal habit.
   - At night, the top of the Garden tab should be the light header, with no dark haze under the status bar.
   - Run `npx wrangler tail` while testing: there should be no errors.
5. **Tell Michael:**
   > Grove 1.4.0 is live: you can be in up to 5 gardens (switch with the chips at the top of Garden), the person who started a garden can delete it from the You tab, and the haze at the top of the garden is gone. Close and reopen the app to update.

**Not changing:** secrets, `docs/config.js`, `worker/wrangler.toml`.

---

## Update 1.3.0 — Times a week, time field fix (December 2026)

**Already done if** `/api/health` shows `"version":"1.3.0"` **and** `version.json` shows `1.3.0`.

**This update includes 1.2.1.** If 1.2.1 isn't live yet, skip its section below: applying 1.3.0 covers both.

**What changes:**
- **Custom times a week:** in Add habit → Custom, "How often" now offers Every day / Weekdays / **Times a week**. Choosing Times a week shows a − / + picker for 1–6 times. These habits count toward a weekly goal and never block a day, the same as the old "3× a week". The frequency is stored in the existing `freq` column as `weekly1`…`weekly6`; old `weekly3` habits are the same thing.
- **Time field fix:** the "Check in by" time field fits the screen width on iPhone, so the page no longer scrolls sideways.
- Plus everything in 1.2.1: Katameros removed from the suggestions, and the Agpeya presets replaced by Morning prayer and Prayer before bed.

**No database change**, no new secrets.

**Files in this update** (copy over the repo's copies):

| File | Change |
|---|---|
| `worker/src/index.js` | `FREQS` accepts `weekly1`…`weekly6`; weekly counts work for any of them; `VERSION = '1.3.0'` |
| `worker/schema.sql` | Comment only |
| `docs/app.js` | Suggested habits (1.2.1); frequency labels; Times-a-week picker |
| `docs/styles.css` | New rules at the end (time field, picker) |
| `docs/index.html`, `docs/sw.js` | `?v=6`, cache `grove-v6` |
| `docs/version.json` | `1.3.0` |
| `CHANGELOG.md`, `UPDATE_INSTRUCTIONS.md` | New entries |

**Before copying:** check `git log -1`. If the repo has commits newer than "Grove 1.2.0…" that touch these files, don't overwrite them. Merge the changes by hand (`git diff` between the repo and the zip shows exactly what to carry over), and use the next unused version numbers.

**Steps:**
1. Deploy the API first; the new API still works with the old app: `cd worker && npx wrangler deploy`, then `curl -s https://API/api/health` should show `"version":"1.3.0"`.
2. Commit (`Grove 1.3.0: times a week, time field fix, simpler prayer suggestions`) and push. Then `curl -s https://michaelbes.github.io/grove/version.json` should show `1.3.0`.
3. Test on a phone-sized window (390 px wide):
   - **Add habit → Custom:** the page must not scroll sideways, including with "Remind me" on.
   - Tap **Times a week**: the picker appears at 3. Tap + up to 6 (+ then greys out) and − down to 1.
   - Add a habit at 4× a week. My tree should show "0 of 4 this week". Check it off and it shows "1 of 4 this week".
   - **Suggested:** no Katameros or Agpeya; Morning prayer and Prayer before bed are listed.
4. **Tell Michael:**
   > Grove 1.3.0 is live: custom habits can be any number of times a week, the time box no longer scrolls sideways, and the prayer suggestions are simpler. Close and reopen the app to update.

**Not changing:** database, secrets, `docs/config.js`, `worker/wrangler.toml`.

---

## Update 1.2.1 — Simpler prayer suggestions (December 2026)

**Already done if** `/api/health` shows `"version":"1.2.1"` **and** `version.json` shows `1.2.1`.

**What changes:**
- In **Add habit → Suggested**, "Daily Katameros readings" is removed.
- "Agpeya – Prime" and "Agpeya – Compline" are replaced by **"Morning prayer"** (due 9:00 AM) and **"Prayer before bed"** (due 10:00 PM), so each person follows their own prayer rule.
- **No change to existing data:** anyone who already added one of the old habits keeps it, with its history. If Michael wants old habits renamed, ask him first; don't edit habits in the database.

**Files in this update** (copy over the repo's copies):

| File | Change |
|---|---|
| `docs/app.js` | The suggested-habit list (the `PRESETS` block) |
| `docs/version.json` | `1.2.1` |
| `docs/index.html` | `?v=4` → `?v=5` |
| `docs/sw.js` | `grove-v4` → `grove-v5`, `?v=4` → `?v=5` |
| `worker/src/index.js` | `VERSION = '1.2.1'` only |
| `CHANGELOG.md`, `UPDATE_INSTRUCTIONS.md` | New 1.2.1 entries |

**Before copying:** if the repo has changed since 1.2.0 (`git log -1` is newer than "Grove 1.2.0…"), don't overwrite those files. Apply the same edits by hand instead: in `docs/app.js`, delete the `katameros` preset line and replace the two `agpeya-…` preset lines with:
```js
    { key: 'prayer-morning', name: 'Morning prayer', freq: 'daily', due: '09:00', sub: 'Your own prayer rule' },
    { key: 'prayer-night', name: 'Prayer before bed', freq: 'daily', due: '22:00', sub: 'Your own prayer rule' },
```
Then bump the version numbers as listed above, to the next unused ones.

**Steps:**
1. `cd worker && npx wrangler deploy`, then `curl -s https://API/api/health` should show `"version":"1.2.1"`.
2. Commit (`Grove 1.2.1: simpler prayer suggestions`) and push. Wait for Pages, then `curl -s https://michaelbes.github.io/grove/version.json` should show `1.2.1`.
3. Test: open the site → **Add habit → Suggested**. The Spiritual list should show Morning prayer, Prayer before bed, A Psalm a day, Spiritual book and Synaxarium, and no Katameros or Agpeya.

**Not changing:** database, secrets, `docs/config.js`, `worker/wrangler.toml`.

---

## Update 1.2.0 — Partial credit, private habits, invitations, recovery (December 2026)

**Already done if** `/api/health` shows `"version":"1.2.0"` **and** `version.json` shows `1.2.0`. If only one of them does, do just the half that's missing: deploy the Worker, or publish the app.

**What changes:**
- Partial credit: at least half of required habits done earns +0.5 growth and pauses the streak instead of wilting.
- A full tree keeps growing another tree every further 40 growth.
- The shared tree grows by the share of the garden showing up each day instead of needing everyone.
- Personal habit names stay private; garden members only see shared habits.
- Shared habits arrive as invitations to accept or decline.
- One-time transfer codes sign in on a computer or new phone. The garden admin can issue recovery codes and delete accounts with the `ADMIN_KEY` secret.
- Nudges only after midday in the recipient's time zone, capped per recipient across the garden; cheers capped per recipient too; no automatic partner alert.
- Accidental zooming stopped (`touch-action: manipulation`, text inputs at 16px) while pinch-to-zoom stays.

**Deploy steps this update needs:**
1. **New secret `ADMIN_KEY`** on the `grove-api` Worker. Michael sets it himself in the Cloudflare dashboard (Workers & Pages → grove-api → Settings → Variables and Secrets → Add → Secret). Never commit it or paste it in chat. Recovery codes and admin account deletion return 403 until it is set.
2. **Database additions** (skip any that already exist; the live database already has them). Run `worker/schema.sql` against `grove-db` — it is safe to run more than once — or apply just the new parts:
   ```sql
   ALTER TABLE habits ADD COLUMN status TEXT NOT NULL DEFAULT 'active';
   ALTER TABLE habits ADD COLUMN invited_by TEXT;
   CREATE TABLE IF NOT EXISTS sessions (token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL, created_at INTEGER NOT NULL);
   CREATE TABLE IF NOT EXISTS recovery_codes (code_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL, kind TEXT NOT NULL, expires_at INTEGER NOT NULL, created_at INTEGER NOT NULL);
   ```
   The two `ALTER TABLE` lines error if the columns already exist; that error means they are already applied.
3. **Deploy the Worker, then publish the app** (push to `main`; GitHub Pages serves `docs/`). Verify:
   ```bash
   curl -s https://API/api/health                 # → "version":"1.2.0"
   curl -s https://michaelbes.github.io/grove/version.json   # → {"version":"1.2.0"}
   ```

**Not changing:** `docs/config.js` and `worker/wrangler.toml` live values (never overwrite them with placeholders), VAPID keys, icons, manifest.

---

## Update 1.1.0 — Forest garden (December 2026)

**Already done if** `/api/health` shows `"version":"1.1.0"` **and** `version.json` shows `1.1.0`. If only one of them does, do just the half that's missing: step 3 for the API, steps 4–5 for the app.

**What changes:**
- The Garden tab becomes an illustrated forest scene where everyone's trees stand together, with the shared tree in the middle. It shows a day sky, or moon, stars and fireflies in the evening.
- Flowers at each tree's base show habits done today.
- Tapping a tree opens a details sheet: stage, streak, growth, today's habits with check-in times, and **Nudge** / **Send a cheer** buttons.
- New **cheers**: up to 3 per friend per day, sent as a push notification.
- The API now reports its version and sends check-in times.

**Not changing:** database tables (no migration), secrets, `config.js`, `wrangler.toml`, icons, manifest.

**Files in this update** (copy from the zip into the same paths in the repo):

| File | Change |
|---|---|
| `worker/src/index.js` | Cheers endpoint, check-in times, version number |
| `docs/app.js` | Forest garden, tree details sheet, cheers |
| `docs/styles.css` | Forest and sheet styles (added at the end) |
| `docs/index.html` | Cache version `?v=1` → `?v=2` |
| `docs/sw.js` | Cache name `grove-v1` → `grove-v2` |
| `docs/version.json` | **New file**: `{"version":"1.1.0"}` |
| `UPDATE_INSTRUCTIONS.md`, `CHANGELOG.md` | **New files** (this guide and the change log) |
| `DEPLOY_INSTRUCTIONS.md`, `README.md` | Small notes pointing to this file |

### Steps

1. **Get the repo up to date** locally:
   ```bash
   gh repo clone michaelbes/grove    # or, in an existing clone: git pull
   cd grove
   ```
2. **Copy the files** listed above from the unzipped package into the repo. **Skip `docs/config.js` and `worker/wrangler.toml`.** Then check:
   ```bash
   git status                                     # only the files in the table should be modified/new
   git diff --stat docs/config.js worker/wrangler.toml   # must print nothing
   ```
3. **Deploy the API first.** The new API still works with the old app, so this order means nothing breaks in between.
   ```bash
   cd worker
   npm install
   npx wrangler deploy
   curl -s https://API/api/health                 # → "version":"1.1.0"
   cd ..
   ```
4. **Publish the app:**
   ```bash
   git add -A
   git status        # must NOT list node_modules, .wrangler or .dev.vars
   git commit -m "Grove 1.1.0: forest garden, cheers"
   git push
   ```
   Wait 1–3 minutes for Pages, then:
   ```bash
   curl -s https://michaelbes.github.io/grove/version.json   # → {"version":"1.1.0"}
   ```
5. **Test:**
   - Open the site and go to **Garden**. It should show the forest scene, not cards. If it still shows cards, reload twice: the service worker swaps to the new cache on the second load.
   - Tap a tree: the details sheet should slide up. Tap the shared tree: it should list each member and the shared habits.
   - Run check 0.8 again to confirm CORS still passes.
   - Run `npx wrangler tail` in `worker/` while tapping around. There should be no errors.
6. **Tell Michael:**
   > Grove 1.1.0 is live: the Garden is now a forest. Tap any tree to see how that person is doing, nudge them, or send a cheer. On your phone, close and reopen Grove (maybe twice) to get the new version.

---

## How future updates will look

Each new version adds a section **above this line** in the same format:

- what's already done if
- what changes
- the file list
- steps
- tests
- a message for Michael

Versions are applied oldest first. Every update:
- bumps `VERSION` in `worker/src/index.js` and `docs/version.json`
- bumps the `?v=` numbers in `docs/index.html` and `docs/sw.js`, plus the `CACHE` name in `sw.js`
- never overwrites `docs/config.js` or `worker/wrangler.toml` (changes to those are described as edits instead)
- lists any database change as an explicit `wrangler d1 execute … --remote` command
