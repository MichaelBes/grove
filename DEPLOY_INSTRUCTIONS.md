# Grove — deployment instructions (for an AI assistant)

> **This package is version 1.1.0.** If Grove is already deployed (the site `michaelbes.github.io/grove` loads), use **`UPDATE_INSTRUCTIONS.md`** instead of this file. This file is for a first-time setup only.

You are deploying **Grove**, a shared habit-tracker web app for Michael (GitHub: `michaelbes`).
It has two parts:

| Part | Folder | Where it goes |
|---|---|---|
| Front end (static web app / PWA) | `docs/` | GitHub Pages, repo `michaelbes/grove`, served from the `/docs` folder of `main` |
| Back end (API, database, push notifications, reminders) | `worker/` | A **new** Cloudflare Worker named `grove-api` with a **new** D1 database named `grove-db`, on Michael's existing Cloudflare account |

Final result:
- App: `https://michaelbes.github.io/grove/`
- API: `https://grove-api.<account-subdomain>.workers.dev`

Everything fits in the free tiers of GitHub and Cloudflare.

---

## Ground rules

1. **Don't touch anything that already exists.** Michael already has other projects on this Cloudflare account and GitHub (for example his Coptic calendar). Do not edit, redeploy, rename or delete any other Worker, Pages project, D1 database, DNS record, route or repository. Only create `grove-api`, `grove-db` and the `grove` repo.
2. **Never commit secrets.** The VAPID *private* key goes only into Cloudflare as a secret (step B5). Don't put it in any file in the repo, in a commit message, or in an issue. The `.gitignore` already excludes `node_modules/`, `.wrangler/` and `.dev.vars`.
3. **Ask Michael before anything that costs money** or needs a paid plan, such as a private repo with Pages on a free GitHub plan, or upgrading Cloudflare.
4. If a name is already taken (a `grove` repo, a `grove-api` worker or a `grove-db` database already exists), **stop and ask Michael**. Don't overwrite it. Suggest `grove-app` / `grove-app-api` / `grove-app-db` instead.
5. Run every command from the folder it says. Don't change the app's code unless a step below tells you to.

---

## What's in this package

```
grove/
├── DEPLOY_INSTRUCTIONS.md      ← this file (first-time setup)
├── UPDATE_INSTRUCTIONS.md      ← upgrading an existing deployment
├── CHANGELOG.md
├── README.md                   ← overview for humans
├── .gitignore
├── docs/                       ← the web app (GitHub Pages serves this folder)
│   ├── index.html
│   ├── app.js                  ← all app logic (plain JS, no build step)
│   ├── styles.css
│   ├── config.js               ← YOU EDIT: API_URL (step C2)
│   ├── sw.js                   ← service worker: offline cache + push notifications
│   ├── manifest.webmanifest    ← "Add to Home Screen" settings
│   ├── version.json            ← which app version is live
│   └── icons/                  ← app icons
└── worker/                     ← the API (Cloudflare Worker)
    ├── wrangler.toml           ← YOU EDIT: database_id, VAPID_PUBLIC_KEY, ALLOWED_ORIGINS
    ├── package.json
    ├── package-lock.json
    ├── schema.sql              ← database tables
    ├── scripts/generate-vapid-keys.mjs
    └── src/
        ├── index.js            ← API routes + scheduled reminders
        └── webpush.js          ← push notification encryption (no npm packages)
```

---

## A. Prerequisites

1. **Node.js 18 or newer** and **git**. Check with `node -v` and `git --version`.
2. **GitHub access** to the `michaelbes` account, through the `gh` CLI (`gh auth status`) or the website.
3. **Cloudflare access** to Michael's account, in one of two ways:
   - Interactive: `npx wrangler login` (opens a browser), or
   - Token: set `CLOUDFLARE_API_TOKEN` to an API token with **Workers Scripts: Edit**, **D1: Edit** and **Account Settings: Read**. If the login can see more than one account, also set `CLOUDFLARE_ACCOUNT_ID`.

---

## B. Back end (Cloudflare)

All commands in this section run from the `worker/` folder.

### B1. Install tools
```bash
cd worker
npm install
npx wrangler whoami        # must show Michael's Cloudflare account
```

### B2. Create the database
```bash
npx wrangler d1 create grove-db
```
This prints a block containing `database_id = "xxxxxxxx-xxxx-..."`.
Open `worker/wrangler.toml` and replace `REPLACE_WITH_D1_DATABASE_ID` with that id.

(If it says the name already exists, follow ground rule 4.)

### B3. Create the tables
```bash
npx wrangler d1 execute grove-db --remote --file=schema.sql
```
It should report success. Running it again is safe.

### B4. Generate the push-notification keys
```bash
node scripts/generate-vapid-keys.mjs
```
This prints two lines:
```
VAPID_PUBLIC_KEY=B...   (87 characters)
VAPID_PRIVATE_KEY=...   (43 characters)
```
- Put the **public** key into `worker/wrangler.toml`, replacing `REPLACE_WITH_VAPID_PUBLIC_KEY`. The public key is safe to commit.
- Keep the **private** key for step B5. Also give both keys to Michael privately (e.g. to store in his password manager). Don't write them into the repo.
- Generate keys **once**. New keys would switch off notifications for everyone until they turn them on again.

### B5. Check the allowed sites, deploy, then add the secret
`ALLOWED_ORIGINS` in `wrangler.toml` already has `https://michaelbes.github.io` (the GitHub Pages address) and `http://localhost:8080` (local testing). Origins never have a path or a trailing slash. If the app will also be served from a custom domain, add it, separated by a comma.

`VAPID_SUBJECT` is already `mailto:michaelbeshara3@gmail.com`. Leave it.

Deploy:
```bash
npx wrangler deploy
```
If Cloudflare asks to register a `workers.dev` subdomain, the account doesn't have one yet: pick one (e.g. `michaelbes`) and continue.
The output ends with the Worker's address, e.g. `https://grove-api.michaelbes.workers.dev`. **Save this URL**; it's the `API_URL` in step C2.
It should also list the cron schedule `*/15 * * * *`.

Then add the private key as a secret and paste the private key when prompted:
```bash
npx wrangler secret put VAPID_PRIVATE_KEY
```

Also set an admin key Michael chooses himself (used in the app's You page to
issue one-time recovery codes for people who lost their sign-in key). It is
never stored in the repo or on a device:
```bash
npx wrangler secret put ADMIN_KEY
```

### B6. Check the back end
Replace `API` with the URL from B5:
```bash
curl https://API/api/health
# → {"ok":true,"app":"grove-api","version":"1.1.0"}

curl https://API/api/config
# → {"vapidPublicKey":"B..."}   (the same public key as in wrangler.toml, not null)

curl -s -D - -o /dev/null -H "Origin: https://michaelbes.github.io" https://API/api/health | grep -i access-control-allow-origin
# → access-control-allow-origin: https://michaelbes.github.io
```
If any of these don't match, fix it before you continue (see Troubleshooting).

---

## C. Front end (GitHub Pages)

### C1. Create the repo
Create a **public** repository `michaelbes/grove`. GitHub Pages on a free account only works for public repos; if Michael wants it private, ask him first (ground rule 3). The code holds no secrets, so public is fine.
```bash
gh repo create michaelbes/grove --public --description "Grove — keep each other growing"
```

### C2. Point the app at the API
Edit `docs/config.js` and set `API_URL` to the Worker URL from B5. Use no trailing slash and no `/api`:
```js
window.GROVE_CONFIG = {
  API_URL: 'https://grove-api.michaelbes.workers.dev',
};
```

### C3. Commit and push everything
From the package root (the folder holding `docs/` and `worker/`):
```bash
git init -b main
git add .
git status        # must NOT list node_modules, .wrangler or .dev.vars
git commit -m "Grove: first version"
git remote add origin https://github.com/michaelbes/grove.git
git push -u origin main
```
The edited `wrangler.toml` (with database_id and the public key) **should** be committed. The private key must not appear anywhere. Check with `git grep -n "<first 10 characters of the private key>"`, which should find nothing.

### C4. Turn on GitHub Pages
On the website: repo → **Settings → Pages → Build and deployment → Source: "Deploy from a branch" → Branch: `main`, Folder: `/docs` → Save.**

Or with the CLI:
```bash
gh api -X POST repos/michaelbes/grove/pages -f "source[branch]=main" -f "source[path]=/docs"
```
Wait 1–3 minutes, then check `https://michaelbes.github.io/grove/` (it should load the Grove welcome screen, a tree with "Grove / Keep each other growing"):
```bash
curl -s -o /dev/null -w "%{http_code}\n" https://michaelbes.github.io/grove/      # → 200
curl -s https://michaelbes.github.io/grove/config.js                              # → shows the real API_URL
```

---

## D. Test end to end

1. Open `https://michaelbes.github.io/grove/` in a desktop browser. The welcome screen should appear without a "can't reach Grove" message.
2. Sign up as a test user named `Test`, add a habit, and check it off. You should see the watering-can animation and "1 of 1 done".
3. Go to **Garden → Start a garden**. An invite code appears.
4. Check the API logs for errors: `cd worker && npx wrangler tail` (stop with Ctrl+C).
5. **Delete the test data** so Michael starts fresh:
   ```bash
   cd worker
   npx wrangler d1 execute grove-db --remote --command "DELETE FROM checkins; DELETE FROM habits; DELETE FROM push_subs; DELETE FROM events; DELETE FROM gardens; DELETE FROM users;"
   ```
   (Do this **only** right after your own test, before Michael or anyone else has signed up.)

---

## E. Tell Michael it's live

Send him something like:

> Grove is live: https://michaelbes.github.io/grove/
>
> **Set up on iPhone:** open the link in **Safari** → tap **Share** → **Add to Home Screen** → open Grove **from the Home Screen icon** and sign up there. (iPhone keeps Home Screen apps separate from Safari, and notifications only work from the Home Screen app.)
>
> Then:
> 1. Add your habits (Suggested or Custom).
> 2. **Garden → Start a garden**, then **Share invite** and send the code to your friend.
> 3. **You → Turn on notifications → Send a test notification.**
> 4. **You → Sign-in key → Copy** and save it somewhere safe; it's how you get back in on a new phone.
>
> Your friend does the same, except in Garden they tap **Join a garden** and enter your code.
>
> API: https://grove-api.…workers.dev · Repo: https://github.com/michaelbes/grove · Push keys: (sent separately)

---

## F. Updating the app later

- Updates come with their own steps in `UPDATE_INSTRUCTIONS.md`. The general pattern:
- **Front-end change** (anything in `docs/`): edit, then in `docs/index.html` bump `?v=1` → `?v=2` on `styles.css`, `config.js` and `app.js`. In `docs/sw.js`, bump `CACHE = 'grove-v1'` → `'grove-v2'` and the same `?v=` numbers in `SHELL`. Commit and push; Pages redeploys in about a minute. The service worker fetches from the network first, so phones pick it up the next time the app opens.
- **API change** (anything in `worker/`): `cd worker && npx wrangler deploy`.
- **Database change**: add `CREATE TABLE IF NOT EXISTS …` / `ALTER TABLE …` statements and run them with `npx wrangler d1 execute grove-db --remote --command "…"`. Never drop tables with user data.

---

## Troubleshooting

| Symptom | Likely cause and fix |
|---|---|
| App says "The app isn't connected to its server yet" | `docs/config.js` still says `REPLACE_WITH_WORKER_URL`. Do C2, then push. |
| App says "Can't reach Grove" | Wrong `API_URL` (typo, trailing `/api`), or CORS: the site's origin isn't in `ALLOWED_ORIGINS`. Check B6's third command, fix `wrangler.toml` and redeploy. |
| `/api/config` returns `"vapidPublicKey":null` | `VAPID_PUBLIC_KEY` wasn't set in `wrangler.toml` before deploying. Set it and redeploy. |
| Notifications: "Turn on" works but the test says "Couldn't deliver" | The `VAPID_PRIVATE_KEY` secret is missing or doesn't match the public key. Run `npx wrangler secret list`; if needed, put the matching private key again. Check `npx wrangler tail` for "push failed". |
| Notifications never prompt on iPhone | The app was opened in Safari, not from the Home Screen icon. iOS only allows web notifications for Home Screen apps (iOS 16.4+). |
| D1 error "no such table" | Step B3 wasn't run against `--remote`. Run it. |
| `wrangler deploy` complains about `compatibility_date` | Update wrangler (`npm i -D wrangler@latest`) or set `compatibility_date` in `wrangler.toml` to today's date or earlier. |
| Pages shows 404 | Pages isn't pointed at `main` + `/docs`, or the first build is still running. Check repo → Actions. |
| Old version still showing on a phone | Bump the `?v=` numbers and `CACHE` name (section F), push, then close and reopen the app. |

## How the app works (reference)

- **Accounts:** no passwords. Signing up creates a random *sign-in key* stored on the device. The server stores only its SHA-256 hash. The key is shown in **You → Sign-in key** for moving to another phone.
- **Gardens:** a group of people with a 6-letter invite code. Shared habits are copied to each member.
- **Tree rules:** each day where all of a person's required habits are done = +1 growth. Stages: Seed 0, Sprout 3, Sapling 7, Young tree 21, Full tree 40. One missed day = wilting (streak paused); two in a row resets the streak; three or more = dropping leaves and −1 growth per extra missed day. "3× a week" habits never block a day. The shared tree grows on days everyone completes their habits.
- **Notifications** (Web Push, sent by the Worker):
  - cheers from friends any time, max 3 per recipient per day garden-wide
  - nudges after midday in the recipient's time zone, max 2 per recipient per day garden-wide
  - a reminder when your earliest unfinished habit is due
  - a "just checked in" encouragement to garden members who have not finished yet
  - shared-habit invitations (accept or decline; never imposed)
  - a "joined your garden" message when someone new joins
  The cron runs every 15 minutes.
- **Free-tier usage:** a handful of users is a few hundred requests a day, far under the free Workers limit of 100,000 requests per day.
