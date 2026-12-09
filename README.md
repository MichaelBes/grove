# Grove

**Keep each other growing.** A shared habit tracker you install from the web ("Add to Home Screen"). Each person grows a tree by checking off their daily habits: spiritual readings, deep work, no-phone mornings, whatever you choose. Friends share a garden, see each other's trees, and can send a nudge when someone falls behind.

- Check off a habit → a watering can waters your tree, with a sound and a vibration on supported phones.
- Keep it up → the tree grows: Seed → Sprout → Sapling → Young tree → Full tree, with a celebration at each stage.
- Miss days → the tree wilts and drops leaves. Check in again to revive it.
- Garden → a forest where everyone's trees stand together. Tap a tree to see how a friend is doing, nudge them or send a cheer. The shared tree in the middle only grows on days everyone checks in.

## Structure

- `docs/` is the web app: plain HTML/CSS/JS with no build step, served by GitHub Pages.
- `worker/` is the API: a Cloudflare Worker with a D1 database, Web Push notifications and a 15-minute reminder cron.

First-time setup: **[DEPLOY_INSTRUCTIONS.md](DEPLOY_INSTRUCTIONS.md)**. Upgrading a live install: **[UPDATE_INSTRUCTIONS.md](UPDATE_INSTRUCTIONS.md)**. What changed: [CHANGELOG.md](CHANGELOG.md).

## Run it locally

```bash
cd worker
npm install
node scripts/generate-vapid-keys.mjs           # copy both lines into worker/.dev.vars as KEY="value"
npx wrangler d1 execute grove-db --local --file=schema.sql
npx wrangler dev --port 8787 --test-scheduled  # API at http://localhost:8787

# in another terminal
cd docs
# temporarily set API_URL in config.js to 'http://localhost:8787'
python3 -m http.server 8080                    # app at http://localhost:8080
```

To trigger the reminder cron locally: `curl "http://localhost:8787/__scheduled?cron=*/15+*+*+*+*"`.

## How the rules work now

- Finishing all of today's required habits = +1 growth and the streak grows.
  Finishing at least half = +0.5 growth, streak paused. Under half = a missed
  day (wilt, then streak reset, then dropping leaves).
- A full tree (40 growth) is not the end: every further 40 growth grows
  another tree for the grove.
- The shared tree grows by the share of the garden that showed up that day,
  so one person's hard day slows it instead of stopping it.
- Cheers can be sent any time (max 3 per person per day from the whole
  garden). Nudges only after midday in the recipient's time zone (max 2 per
  person per day). Friends are never auto-alerted by a robot; when someone
  finishes, garden members who have not finished get a "just checked in"
  encouragement.
- Personal habit names are private. Only shared habits are visible to the
  garden, and a shared habit arrives as an invitation each person can accept
  or decline.
- Sign-in keys are only ever stored hashed. A signed-in device can issue a
  one-time code to sign in on a computer or new phone, and the garden admin
  can issue a one-time recovery code (with the Worker's `ADMIN_KEY` secret)
  for someone who lost their key. Nobody can see anyone else's key.
