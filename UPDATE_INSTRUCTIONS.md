# Grove — update instructions (for an AI assistant)

This file brings an existing Grove deployment up to the version in this package. **Latest version: 1.2.1.**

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
