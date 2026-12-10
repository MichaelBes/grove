// Grove API — Cloudflare Worker + D1.
// Routes are under /api/*. Auth is a bearer "sign-in key" stored on the device.

import { sendPush, bytesToB64u } from './webpush.js';

// ---------- tree rules ----------
const STAGES = [
  { key: 'seed', name: 'Seed', at: 0 },
  { key: 'sprout', name: 'Sprout', at: 3 },
  { key: 'sapling', name: 'Sapling', at: 7 },
  { key: 'young', name: 'Young tree', at: 21 },
  { key: 'full', name: 'Full tree', at: 40 },
];
// weeklyN = N times a week (1–6), e.g. weekly3. These never block a day; they count toward a weekly goal.
const FREQS = ['daily', 'weekdays', 'weekly1', 'weekly2', 'weekly3', 'weekly4', 'weekly5', 'weekly6'];
const NUDGES_PER_DAY = 2; // per recipient, across the whole garden
const CHEERS_PER_DAY = 3; // per recipient, across the whole garden
const NUDGE_EARLIEST = '12:00'; // no nudges in the morning, in the recipient's time zone
const VERSION = '1.5.0';
const MAX_GARDENS = 5;
const DEFAULT_TZ = 'America/Chicago';

export function stageFor(gp) {
  let i = 0;
  STAGES.forEach((s, j) => { if (gp >= s.at) i = j; });
  const s = STAGES[i], next = STAGES[i + 1];
  // A full tree is not the end: every further 40 growth grows another tree
  // for the grove, and progress keeps counting toward the next one.
  const treesGrown = Math.floor(gp / 40);
  return {
    key: s.key, name: s.name, index: i, gp, treesGrown,
    nextName: next ? next.name : 'next tree',
    toNext: next ? next.at - gp : (treesGrown + 1) * 40 - gp,
    progress: next ? (gp - s.at) / (next.at - s.at) : (gp % 40) / 40,
  };
}

// ---------- dates (all "days" are YYYY-MM-DD in the user's own time zone) ----------
function safeTz(tz) {
  try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); return tz; } catch { return DEFAULT_TZ; }
}
export function localNow(tz, date = new Date()) {
  const f = new Intl.DateTimeFormat('en-CA', {
    timeZone: safeTz(tz || DEFAULT_TZ), year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  });
  const p = Object.fromEntries(f.formatToParts(date).map((x) => [x.type, x.value]));
  return { day: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}` };
}
export function addDays(day, n) {
  const d = new Date(day + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
const weekdayOf = (day) => new Date(day + 'T12:00:00Z').getUTCDay(); // 0 = Sunday
const weekStart = (day) => addDays(day, -((weekdayOf(day) + 6) % 7)); // Monday
function addMinutes(hhmm, mins) {
  const [h, m] = hhmm.split(':').map(Number);
  const t = Math.min(23 * 60 + 59, h * 60 + m + mins);
  return `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`;
}

export function requiredOn(h, day) {
  if (h.created_day > day) return false;
  if (h.archived_day && h.archived_day <= day) return false;
  if (h.freq === 'daily') return true;
  if (h.freq === 'weekdays') { const w = weekdayOf(day); return w >= 1 && w <= 5; }
  return false; // weekly3 habits never block a day; they count toward a weekly goal
}

// Walks every day since the user's first habit and works out growth, streak and health.
// A day with no required habits is neutral. Finishing everything = +1 growth and
// the streak grows. Finishing at least half = +0.5 growth, streak paused (partial
// credit, so one unfinished habit does not erase the rest). Under half = a missed
// day: one = wilting (streak paused), two in a row resets the streak, three or
// more drops leaves and starts losing growth.
export function computeUser(habits, doneSet, today, nowTime) {
  const dayStatus = {};
  let gp = 0, streak = 0, missRun = 0;
  if (habits.length) {
    let d = habits.reduce((m, h) => (h.created_day < m ? h.created_day : m), today);
    for (let guard = 0; d <= today && guard < 4000; guard++, d = addDays(d, 1)) {
      const req = habits.filter((h) => requiredOn(h, d));
      if (!req.length) { dayStatus[d] = 'neutral'; continue; }
      const doneCount = req.filter((h) => doneSet.has(h.id + '|' + d)).length;
      const complete = doneCount === req.length;
      const partial = !complete && doneCount > 0 && doneCount * 2 >= req.length;
      if (complete) { gp++; streak++; missRun = 0; dayStatus[d] = 'complete'; }
      else if (partial) { gp += 0.5; missRun = 0; dayStatus[d] = d === today ? 'pending' : 'partial'; }
      else if (d === today) { dayStatus[d] = 'pending'; }
      else {
        missRun++; dayStatus[d] = 'missed';
        if (missRun >= 2) streak = 0;
        if (missRun >= 3) gp = Math.max(0, gp - 1);
      }
    }
  }
  const reqToday = habits.filter((h) => requiredOn(h, today));
  const doneToday = reqToday.filter((h) => doneSet.has(h.id + '|' + today)).length;
  const complete = reqToday.length > 0 && doneToday === reqToday.length;
  const undue = reqToday.filter((h) => !doneSet.has(h.id + '|' + today) && h.due_time).map((h) => h.due_time).sort();
  const thirsty = !complete && undue.length > 0 && undue[0] <= nowTime;
  let health = 'healthy';
  if (!complete) health = missRun === 0 ? (thirsty ? 'thirsty' : 'healthy') : missRun <= 2 ? 'wilting' : 'dropping';
  return {
    tree: stageFor(gp), health, streak, missRun, dayStatus,
    today: { done: doneToday, total: reqToday.length, complete, thirsty, earliestDue: undue[0] || null },
  };
}

export function computeShared(gardenStartDay, members, today) {
  // The shared tree grows by the share of the garden that showed up:
  // everyone complete = +1, half the garden = +0.5, and so on. One person
  // having a hard day slows the tree instead of stopping it entirely.
  let gp = 0, streak = 0, missRun = 0;
  for (let d = gardenStartDay, guard = 0; d <= today && guard < 4000; guard++, d = addDays(d, 1)) {
    const eligible = members.filter((m) => !m.joinedDay || m.joinedDay <= d);
    let score = 0, counted = 0;
    for (const m of eligible) {
      if (d === today) {
        if (!m.result.today.total) continue;
        counted++;
        score += m.result.today.complete ? 1 : (m.result.today.done * 2 >= m.result.today.total && m.result.today.done > 0 ? 0.5 : 0);
      } else {
        const st = m.result.dayStatus[d];
        if (!st || st === 'neutral') continue;
        counted++;
        score += st === 'complete' ? 1 : st === 'partial' ? 0.5 : 0;
      }
    }
    if (!counted) continue;
    const frac = score / counted;
    gp += frac;
    if (d === today) continue; // today is not over; do not judge the streak yet
    if (frac === 1) { streak++; missRun = 0; }
    else if (frac >= 0.5) { missRun = 0; }
    else {
      missRun++;
      if (missRun >= 2) streak = 0;
      if (missRun >= 3) gp = Math.max(0, gp - 1);
    }
  }
  const todayAll = members.length > 0 && members.every((m) => m.result.today.complete || m.result.today.total === 0);
  return { tree: stageFor(gp), streak, health: missRun === 0 ? 'healthy' : missRun <= 2 ? 'wilting' : 'dropping', allDoneToday: todayAll };
}

// ---------- http helpers ----------
class HttpError extends Error { constructor(status, msg) { super(msg); this.status = status; } }
const bad = (msg) => new HttpError(400, msg);

function corsHeaders(req, env) {
  const origin = req.headers.get('Origin') || '';
  const allowed = (env.ALLOWED_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean);
  const ok = allowed.includes('*') || allowed.includes(origin);
  return {
    'Access-Control-Allow-Origin': ok ? origin || '*' : allowed[0] || '',
    'Access-Control-Allow-Methods': 'GET,POST,PATCH,DELETE,OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type,Authorization',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  };
}
function json(data, status, req, env) {
  return new Response(JSON.stringify(data), {
    status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...corsHeaders(req, env) },
  });
}
async function body(req) {
  try { return await req.json(); } catch { return {}; }
}
async function sha256hex(s) {
  const h = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return [...new Uint8Array(h)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
const uid = () => crypto.randomUUID();
const cleanName = (s, max) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, max);
function inviteCode() {
  const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const r = crypto.getRandomValues(new Uint8Array(6));
  return [...r].map((b) => A[b % A.length]).join('');
}
// One-time sign-in code, shown as XXXX-XXXX. Only its hash is stored.
function oneTimeCode() {
  const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const r = crypto.getRandomValues(new Uint8Array(8));
  const raw = [...r].map((b) => A[b % A.length]).join('');
  return raw.slice(0, 4) + '-' + raw.slice(4);
}
const normalizeCode = (c) => String(c || '').toUpperCase().replace(/[^A-Z0-9]/g, '');

// ---------- data loading ----------
async function getUserByToken(env, token) {
  if (!token) return null;
  const hash = await sha256hex(token);
  const direct = await env.DB.prepare('SELECT * FROM users WHERE token_hash = ?').bind(hash).first();
  if (direct) return direct;
  return env.DB.prepare('SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ?').bind(hash).first();
}

async function issueCode(env, userId, kind, ttlMs) {
  const code = oneTimeCode();
  await env.DB.prepare('INSERT INTO recovery_codes (code_hash, user_id, kind, expires_at, created_at) VALUES (?, ?, ?, ?, ?)')
    .bind(await sha256hex(normalizeCode(code)), userId, kind, Date.now() + ttlMs, Date.now()).run();
  return code;
}

// ---------- gardens (a person can be in up to MAX_GARDENS) ----------
async function myGardens(env, userId) {
  return (await env.DB.prepare(
    'SELECT g.*, gm.role FROM garden_members gm JOIN gardens g ON g.id = gm.garden_id WHERE gm.user_id = ? ORDER BY gm.joined_at'
  ).bind(userId).all()).results;
}
async function gardenMembers(env, gardenId) {
  return (await env.DB.prepare(
    'SELECT u.*, gm.joined_day AS gm_joined_day, gm.role AS gm_role FROM garden_members gm JOIN users u ON u.id = gm.user_id WHERE gm.garden_id = ? ORDER BY gm.joined_at'
  ).bind(gardenId).all()).results;
}
async function isMember(env, gardenId, userId) {
  return !!(await env.DB.prepare('SELECT 1 AS x FROM garden_members WHERE garden_id = ? AND user_id = ?').bind(gardenId, userId).first());
}
// Shared habits of a garden someone no longer belongs to become their personal habits;
// unanswered invitations from it are dropped. Nobody loses history.
function releaseSharedStatements(env, gardenId, userId) {
  const who = userId ? ' AND user_id = ?' : '';
  const bindArgs = userId ? [gardenId, userId] : [gardenId];
  return [
    env.DB.prepare(`UPDATE habits SET shared_key = NULL, garden_id = NULL WHERE garden_id = ? AND status = 'active'${who}`).bind(...bindArgs),
    env.DB.prepare(`DELETE FROM habits WHERE garden_id = ? AND status = 'pending'${who}`).bind(...bindArgs),
  ];
}
// After someone leaves: an empty garden is deleted (so its code stops working);
// a garden left without an owner passes to the longest-standing member.
async function tidyGarden(env, gardenId) {
  const left = await gardenMembers(env, gardenId);
  if (!left.length) {
    await env.DB.batch([...releaseSharedStatements(env, gardenId), env.DB.prepare('DELETE FROM gardens WHERE id = ?').bind(gardenId)]);
  } else if (!left.some((x) => x.gm_role === 'owner')) {
    await env.DB.prepare("UPDATE garden_members SET role = 'owner' WHERE garden_id = ? AND user_id = ?").bind(gardenId, left[0].id).run();
  }
}

async function computeFor(env, users) {
  const ids = users.map((u) => u.id);
  const qs = ids.map(() => '?').join(',');
  const habits = (await env.DB.prepare(`SELECT * FROM habits WHERE user_id IN (${qs}) ORDER BY created_at`).bind(...ids).all()).results;
  const checks = (await env.DB.prepare(`SELECT habit_id, user_id, day, created_at FROM checkins WHERE user_id IN (${qs})`).bind(...ids).all()).results;
  return users.map((u) => {
    const { day: today, time } = localNow(u.tz);
    const hs = habits.filter((h) => h.user_id === u.id && h.status !== 'pending');
    const mine = checks.filter((c) => c.user_id === u.id);
    const doneSet = new Set(mine.map((c) => c.habit_id + '|' + c.day));
    const result = computeUser(hs, doneSet, today, time);
    const ws = weekStart(today);
    const doneAt = {};
    mine.forEach((c) => { if (c.day === today && c.created_at) doneAt[c.habit_id] = localNow(u.tz, new Date(c.created_at)).time; });
    const list = hs.filter((h) => !h.archived_day || h.archived_day > today).map((h) => ({
      id: h.id, name: h.name, icon: h.icon, freq: h.freq, dueTime: h.due_time, sharedKey: h.shared_key, gardenId: h.garden_id,
      requiredToday: requiredOn(h, today),
      doneToday: doneSet.has(h.id + '|' + today),
      doneAt: doneAt[h.id] || null,
      weekCount: /^weekly\d$/.test(h.freq) ? mine.filter((c) => c.habit_id === h.id && c.day >= ws && c.day <= today).length : null,
    }));
    return { user: u, today, time, habits: list, result };
  });
}

async function buildState(env, me, wantGarden) {
  const gardens = await myGardens(env, me.id);
  const g = gardens.find((x) => x.id === wantGarden) || gardens[0] || null;
  const members = g ? await gardenMembers(env, g.id) : [me];
  const computed = await computeFor(env, members);
  let garden = null;
  const myToday = localNow(me.tz).day;
  let counts = [];
  if (gardens.length) {
    counts = (await env.DB.prepare(`SELECT garden_id, COUNT(*) AS n FROM garden_members WHERE garden_id IN (${gardens.map(() => '?').join(',')}) GROUP BY garden_id`)
      .bind(...gardens.map((x) => x.id)).all()).results;
  }
  if (g) {
    // Caps are per recipient across the whole garden, not per sender.
    const nudges = (await env.DB.prepare("SELECT ref, COUNT(*) AS n FROM events WHERE kind = 'nudge' AND day = ? GROUP BY ref")
      .bind(myToday).all()).results;
    const cheers = (await env.DB.prepare("SELECT ref, COUNT(*) AS n FROM events WHERE kind = 'cheer' AND day = ? GROUP BY ref")
      .bind(myToday).all()).results;
    const shared = computeShared(g.created_day, computed.map((c) => ({ joinedDay: c.user.gm_joined_day, result: c.result })), myToday);
    garden = {
      id: g.id, name: g.name, inviteCode: g.invite_code, role: g.role, isOwner: g.role === 'owner', shared,
      members: computed.map((c) => ({
        id: c.user.id, name: c.user.name, isMe: c.user.id === me.id,
        tree: c.result.tree, health: c.result.health, streak: c.result.streak, today: c.result.today,
        // Only shared habits are visible to the garden. Personal habit
        // names never leave the owner's account.
        habits: c.habits.filter((h) => h.sharedKey && h.gardenId === g.id).map((h) => ({ name: h.name, sharedKey: h.sharedKey, freq: h.freq, dueTime: h.dueTime, requiredToday: h.requiredToday, doneToday: h.doneToday, doneAt: h.doneAt, weekCount: h.weekCount })),
        nudgesLeft: Math.max(0, NUDGES_PER_DAY - ((nudges.find((n) => n.ref === c.user.id) || {}).n || 0)),
        cheersLeft: Math.max(0, CHEERS_PER_DAY - ((cheers.find((n) => n.ref === c.user.id) || {}).n || 0)),
      })),
    };
  }
  const mineC = computed.find((c) => c.user.id === me.id);
  const invites = (await env.DB.prepare("SELECT h.id, h.name, h.freq, h.due_time, h.invited_by, g.name AS garden_name FROM habits h LEFT JOIN gardens g ON g.id = h.garden_id WHERE h.user_id = ? AND h.status = 'pending' ORDER BY h.created_at").bind(me.id).all()).results
    .map((h) => ({ id: h.id, name: h.name, freq: h.freq, dueTime: h.due_time, invitedBy: h.invited_by, gardenName: h.garden_name }));
  const subs = await env.DB.prepare('SELECT COUNT(*) AS n FROM push_subs WHERE user_id = ?').bind(me.id).first();
  return {
    me: { id: me.id, name: me.name, tz: me.tz, pushDevices: subs.n },
    today: mineC.today, time: mineC.time,
    tree: mineC.result.tree, health: mineC.result.health, streak: mineC.result.streak, todayStatus: mineC.result.today,
    habits: mineC.habits, invites, garden, stages: STAGES, maxGardens: MAX_GARDENS,
    gardens: gardens.map((x) => ({ id: x.id, name: x.name, role: x.role, inviteCode: x.invite_code, members: (counts.find((c) => c.garden_id === x.id) || {}).n || 1 })),
  };
}

async function pushToUser(env, userId, data) {
  const { results } = await env.DB.prepare('SELECT * FROM push_subs WHERE user_id = ?').bind(userId).all();
  let delivered = 0;
  for (const s of results) {
    try {
      const status = await sendPush(s, data, env);
      if (status === 404 || status === 410) await env.DB.prepare('DELETE FROM push_subs WHERE endpoint = ?').bind(s.endpoint).run();
      else if (status >= 200 && status < 300) delivered++;
      else console.log('push failed', status, s.endpoint.slice(0, 40));
    } catch (e) { console.log('push error', e.message); }
  }
  return delivered;
}

async function logEvent(env, userId, day, kind, ref = '') {
  await env.DB.prepare('INSERT INTO events (user_id, day, kind, ref, created_at) VALUES (?, ?, ?, ?, ?)').bind(userId, day, kind, ref, Date.now()).run();
}
async function countEvents(env, userId, day, kind, ref) {
  const q = ref === undefined
    ? env.DB.prepare('SELECT COUNT(*) AS n FROM events WHERE user_id = ? AND day = ? AND kind = ?').bind(userId, day, kind)
    : env.DB.prepare('SELECT COUNT(*) AS n FROM events WHERE user_id = ? AND day = ? AND kind = ? AND ref = ?').bind(userId, day, kind, ref);
  return (await q.first()).n;
}

// ---------- routes ----------
async function route(req, env, ctx) {
  const url = new URL(req.url);
  const path = url.pathname.replace(/\/+$/, '');
  const m = req.method;

  if (m === 'GET' && (path === '/api/health' || path === '')) return { ok: true, app: 'grove-api', version: VERSION };
  if (m === 'GET' && path === '/api/config') return { vapidPublicKey: env.VAPID_PUBLIC_KEY || null };

  if (m === 'POST' && path === '/api/signup') {
    const b = await body(req);
    const name = cleanName(b.name, 40);
    if (!name) throw bad('Please enter your name.');
    const token = bytesToB64u(crypto.getRandomValues(new Uint8Array(24)));
    const id = uid();
    await env.DB.prepare('INSERT INTO users (id, name, token_hash, tz, created_at) VALUES (?, ?, ?, ?, ?)')
      .bind(id, name, await sha256hex(token), safeTz(b.tz || DEFAULT_TZ), Date.now()).run();
    return { token };
  }

  // Sign in with a one-time code (transfer to another device, or a code the
  // garden admin issued after someone lost their sign-in key). The code is
  // single-use and only its hash was ever stored; nobody, including the
  // admin, can see anyone's actual sign-in key.
  if (m === 'POST' && path === '/api/signin-code') {
    const b = await body(req);
    const name = cleanName(b.name, 40);
    const row = await env.DB.prepare(
      `SELECT rc.user_id, rc.expires_at FROM recovery_codes rc JOIN users u ON u.id = rc.user_id
       WHERE rc.code_hash = ? AND lower(u.name) = lower(?)`
    ).bind(await sha256hex(normalizeCode(b.code)), name).first();
    if (!row || row.expires_at < Date.now()) throw bad('That code did not work. Check the name and code, or ask for a new one.');
    await env.DB.prepare('DELETE FROM recovery_codes WHERE code_hash = ?').bind(await sha256hex(normalizeCode(b.code))).run();
    const token = bytesToB64u(crypto.getRandomValues(new Uint8Array(24)));
    await env.DB.prepare('INSERT INTO sessions (token_hash, user_id, created_at) VALUES (?, ?, ?)')
      .bind(await sha256hex(token), row.user_id, Date.now()).run();
    return { token };
  }

  // Admin recovery: Michael sets an ADMIN_KEY secret on the Worker and uses
  // it (in the app's You page, never stored on the device) to issue a
  // one-time code for someone who lost their key. Their habits and history
  // stay exactly as they were.
  if (m === 'POST' && path === '/api/admin/recovery-code') {
    if (!env.ADMIN_KEY || req.headers.get('X-Admin-Key') !== env.ADMIN_KEY) throw new HttpError(403, 'Admin key not accepted.');
    const b = await body(req);
    const name = cleanName(b.name, 40);
    const matches = (await env.DB.prepare('SELECT id, name FROM users WHERE lower(name) = lower(?)').bind(name).all()).results;
    if (!matches.length) throw bad('No account with that name.');
    if (matches.length > 1 && !b.userId) return { ambiguous: matches };
    const target = b.userId ? matches.find((x) => x.id === b.userId) : matches[0];
    if (!target) throw bad('No account with that name.');
    const code = await issueCode(env, target.id, 'admin', 24 * 3600 * 1000);
    return { code, name: target.name, expiresInHours: 24 };
  }

  // Admin account deletion: same ADMIN_KEY gate as recovery, plus the
  // account name must be typed again as confirmation. Deletes the account
  // and everything tied to it. If that empties a garden, the garden goes
  // too, so its invite code cannot be reused.
  if (m === 'POST' && path === '/api/admin/delete-account') {
    if (!env.ADMIN_KEY || req.headers.get('X-Admin-Key') !== env.ADMIN_KEY) throw new HttpError(403, 'Admin key not accepted.');
    const b = await body(req);
    const name = cleanName(b.name, 40);
    const confirmName = cleanName(b.confirmName, 40);
    if (!name || confirmName.toLowerCase() !== name.toLowerCase()) throw bad('Type the account name again to confirm deletion.');
    const matches = (await env.DB.prepare('SELECT id, name, garden_id FROM users WHERE lower(name) = lower(?)').bind(name).all()).results;
    if (!matches.length) throw bad('No account with that name.');
    if (matches.length > 1 && !b.userId) return { ambiguous: matches.map((x) => ({ id: x.id, name: x.name })) };
    const target = b.userId ? matches.find((x) => x.id === b.userId) : matches[0];
    if (!target) throw bad('No account with that name.');
    const statements = [
      env.DB.prepare('DELETE FROM checkins WHERE user_id = ?').bind(target.id),
      env.DB.prepare('DELETE FROM habits WHERE user_id = ?').bind(target.id),
      env.DB.prepare('DELETE FROM push_subs WHERE user_id = ?').bind(target.id),
      env.DB.prepare('DELETE FROM sessions WHERE user_id = ?').bind(target.id),
      env.DB.prepare('DELETE FROM recovery_codes WHERE user_id = ?').bind(target.id),
      env.DB.prepare('DELETE FROM events WHERE user_id = ? OR ref = ?').bind(target.id, target.id),
      env.DB.prepare('DELETE FROM garden_members WHERE user_id = ?').bind(target.id),
      env.DB.prepare('DELETE FROM users WHERE id = ?').bind(target.id),
    ];
    const theirGardens = await myGardens(env, target.id);
    await env.DB.batch(statements);
    for (const tg of theirGardens) await tidyGarden(env, tg.id);
    return { deleted: true, id: target.id, name: target.name };
  }

  const auth = req.headers.get('Authorization') || '';
  const me = await getUserByToken(env, auth.replace(/^Bearer\s+/i, ''));
  if (!me) throw new HttpError(401, 'Not signed in.');
  const { day: today } = localNow(me.tz);
  const gsel = url.searchParams.get('g') || null; // the garden the app is showing

  if (m === 'GET' && path === '/api/state') return buildState(env, me, gsel);

  if (m === 'POST' && path === '/api/me') {
    const b = await body(req);
    const name = b.name !== undefined ? cleanName(b.name, 40) : me.name;
    if (!name) throw bad('Name can’t be empty.');
    await env.DB.prepare('UPDATE users SET name = ?, tz = ? WHERE id = ?').bind(name, safeTz(b.tz || me.tz), me.id).run();
    return buildState(env, { ...me, name, tz: safeTz(b.tz || me.tz) }, gsel);
  }

  if (m === 'POST' && path === '/api/transfer-code') {
    const code = await issueCode(env, me.id, 'transfer', 10 * 60 * 1000);
    return { code, expiresInMinutes: 10 };
  }

  if (m === 'POST' && path === '/api/garden/create') {
    if ((await myGardens(env, me.id)).length >= MAX_GARDENS) throw bad(`You can be in up to ${MAX_GARDENS} gardens. Leave one first.`);
    const name = cleanName((await body(req)).name, 40) || `${me.name}'s garden`;
    let code;
    for (let i = 0; i < 6; i++) {
      code = inviteCode();
      if (!(await env.DB.prepare('SELECT id FROM gardens WHERE invite_code = ?').bind(code).first())) break;
    }
    const id = uid();
    await env.DB.batch([
      env.DB.prepare('INSERT INTO gardens (id, name, invite_code, created_day, created_at) VALUES (?, ?, ?, ?, ?)').bind(id, name, code, today, Date.now()),
      env.DB.prepare("INSERT INTO garden_members (garden_id, user_id, role, joined_day, joined_at) VALUES (?, ?, 'owner', ?, ?)").bind(id, me.id, today, Date.now()),
    ]);
    return buildState(env, me, id);
  }

  if (m === 'POST' && path === '/api/garden/join') {
    const code = String((await body(req)).code || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    const g = await env.DB.prepare('SELECT * FROM gardens WHERE invite_code = ?').bind(code).first();
    if (!g) throw bad('No garden with that code. Check the letters and try again.');
    if (await isMember(env, g.id, me.id)) throw bad(`You’re already in ${g.name}.`);
    if ((await myGardens(env, me.id)).length >= MAX_GARDENS) throw bad(`You can be in up to ${MAX_GARDENS} gardens. Leave one first.`);
    await env.DB.prepare("INSERT INTO garden_members (garden_id, user_id, role, joined_day, joined_at) VALUES (?, ?, 'member', ?, ?)").bind(g.id, me.id, today, Date.now()).run();
    // Copy the garden's shared habits to the new member.
    const shared = (await env.DB.prepare(
      `SELECT h.shared_key, h.name, h.icon, h.preset_key, h.freq, h.due_time FROM habits h
       WHERE h.garden_id = ? AND h.shared_key IS NOT NULL AND h.archived_day IS NULL AND h.status = 'active' AND h.user_id != ? GROUP BY h.shared_key`
    ).bind(g.id, me.id).all()).results;
    for (const h of shared) {
      const exists = await env.DB.prepare('SELECT id FROM habits WHERE user_id = ? AND shared_key = ? AND archived_day IS NULL').bind(me.id, h.shared_key).first();
      if (!exists) {
        // Shared habits are invitations: the new member chooses whether to join.
        await env.DB.prepare('INSERT INTO habits (id, user_id, name, icon, preset_key, freq, due_time, shared_key, garden_id, status, invited_by, created_day, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)')
          .bind(uid(), me.id, h.name, h.icon, h.preset_key, h.freq, h.due_time, h.shared_key, g.id, 'pending', g.name, today, Date.now()).run();
      }
    }
    ctx.waitUntil((async () => {
      const others = (await env.DB.prepare('SELECT user_id AS id FROM garden_members WHERE garden_id = ? AND user_id != ?').bind(g.id, me.id).all()).results;
      for (const o of others) await pushToUser(env, o.id, { title: 'Grove', body: `${me.name} joined ${g.name}.`, tag: 'join', url: './#garden' });
    })());
    return buildState(env, me, g.id);
  }

  if (m === 'POST' && path === '/api/garden/leave') {
    const gid = (await body(req)).gardenId || gsel;
    if (!gid || !(await isMember(env, gid, me.id))) throw bad('You’re not in that garden.');
    await env.DB.batch([
      ...releaseSharedStatements(env, gid, me.id),
      env.DB.prepare('DELETE FROM garden_members WHERE garden_id = ? AND user_id = ?').bind(gid, me.id),
    ]);
    await tidyGarden(env, gid);
    return buildState(env, me, null);
  }

  // Only the person who started a garden (or whoever it passed to) can delete it,
  // and they must type its name. Everyone keeps their own habits and trees.
  if (m === 'POST' && path === '/api/garden/delete') {
    const b = await body(req);
    const g = await env.DB.prepare('SELECT g.*, gm.role FROM gardens g JOIN garden_members gm ON gm.garden_id = g.id AND gm.user_id = ? WHERE g.id = ?').bind(me.id, b.gardenId || '').first();
    if (!g) throw bad('You’re not in that garden.');
    if (g.role !== 'owner') throw new HttpError(403, 'Only the person who started this garden can delete it.');
    if (cleanName(b.confirmName, 40).toLowerCase() !== g.name.toLowerCase()) throw bad(`Type the garden name exactly (“${g.name}”) to delete it.`);
    const others = (await env.DB.prepare('SELECT user_id AS id FROM garden_members WHERE garden_id = ? AND user_id != ?').bind(g.id, me.id).all()).results;
    await env.DB.batch([
      ...releaseSharedStatements(env, g.id),
      env.DB.prepare('DELETE FROM garden_members WHERE garden_id = ?').bind(g.id),
      env.DB.prepare('DELETE FROM gardens WHERE id = ?').bind(g.id),
    ]);
    ctx.waitUntil((async () => {
      for (const o of others) await pushToUser(env, o.id, { title: 'Grove', body: `${me.name} closed the garden “${g.name}”. Your habits and tree are kept.`, tag: 'garden-deleted', url: './' });
    })());
    return buildState(env, me, null);
  }

  if (m === 'POST' && path === '/api/habits') {
    const b = await body(req);
    const name = cleanName(b.name, 60);
    if (!name) throw bad('Give the habit a name.');
    const freq = FREQS.includes(b.freq) ? b.freq : 'daily';
    const due = /^\d\d:\d\d$/.test(b.dueTime || '') ? b.dueTime : null;
    const icon = cleanName(b.icon, 20) || null;
    const preset = cleanName(b.presetKey, 40) || null;
    const shareIn = b.shared ? (b.gardenId || gsel) : null;
    if (shareIn && !(await isMember(env, shareIn, me.id))) throw bad('You can only share with a garden you’re in.');
    const targets = shareIn ? await gardenMembers(env, shareIn) : [me];
    const sharedKey = shareIn ? uid() : null;
    const stmts = targets.map((t) => env.DB.prepare(
      'INSERT INTO habits (id, user_id, name, icon, preset_key, freq, due_time, shared_key, garden_id, status, invited_by, created_day, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)'
    ).bind(uid(), t.id, name, icon, preset, freq, due, sharedKey, shareIn, t.id === me.id ? 'active' : 'pending', t.id === me.id ? null : me.name, localNow(t.tz).day, Date.now()));
    await env.DB.batch(stmts);
    if (sharedKey) {
      ctx.waitUntil((async () => {
        for (const t of targets) if (t.id !== me.id) await pushToUser(env, t.id, { title: 'Grove', body: `${me.name} invited you to a shared habit: ${name}. Open Grove to join or pass.`, tag: 'habit', url: './#garden' });
      })());
    }
    return buildState(env, me, gsel);
  }

  // Turn an existing personal habit into a shared one (history kept), or back.
  const sh = path.match(/^\/api\/habits\/([\w-]+)\/(share|unshare)$/);
  if (sh && m === 'POST') {
    const h = await env.DB.prepare("SELECT * FROM habits WHERE id = ? AND user_id = ? AND status = 'active'").bind(sh[1], me.id).first();
    if (!h || (h.archived_day && h.archived_day <= today)) throw new HttpError(404, 'Habit not found.');
    if (sh[2] === 'unshare') {
      if (!h.shared_key) throw bad('That habit isn’t shared.');
      await env.DB.prepare('UPDATE habits SET shared_key = NULL, garden_id = NULL WHERE id = ?').bind(h.id).run();
      return buildState(env, me, gsel);
    }
    if (h.shared_key) throw bad('That habit is already shared.');
    const gid = (await body(req)).gardenId || gsel;
    if (!gid || !(await isMember(env, gid, me.id))) throw bad('You can only share with a garden you’re in.');
    const g = await env.DB.prepare('SELECT * FROM gardens WHERE id = ?').bind(gid).first();
    const sharedKey = uid();
    const others = (await gardenMembers(env, gid)).filter((t) => t.id !== me.id);
    await env.DB.batch([
      env.DB.prepare('UPDATE habits SET shared_key = ?, garden_id = ? WHERE id = ?').bind(sharedKey, gid, h.id),
      ...others.map((t) => env.DB.prepare(
        'INSERT INTO habits (id, user_id, name, icon, preset_key, freq, due_time, shared_key, garden_id, status, invited_by, created_day, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)'
      ).bind(uid(), t.id, h.name, h.icon, h.preset_key, h.freq, h.due_time, sharedKey, gid, 'pending', me.name, localNow(t.tz).day, Date.now())),
    ]);
    ctx.waitUntil((async () => {
      for (const t of others) await pushToUser(env, t.id, { title: 'Grove', body: `${me.name} invited you to a shared habit in ${g.name}: ${h.name}. Open Grove to join or pass.`, tag: 'habit', url: './#garden' });
    })());
    return buildState(env, me, gid);
  }

  const inv = path.match(/^\/api\/habits\/([\w-]+)\/(accept|decline)$/);
  if (inv && m === 'POST') {
    const h = await env.DB.prepare("SELECT * FROM habits WHERE id = ? AND user_id = ? AND status = 'pending'").bind(inv[1], me.id).first();
    if (!h) throw new HttpError(404, 'Invitation not found.');
    if (inv[2] === 'accept') {
      // The habit starts counting from the day they accept, not the invite day.
      await env.DB.prepare("UPDATE habits SET status = 'active', created_day = ? WHERE id = ?").bind(today, h.id).run();
    } else {
      await env.DB.prepare('DELETE FROM habits WHERE id = ?').bind(h.id).run();
    }
    return buildState(env, me, gsel);
  }

  const hm = path.match(/^\/api\/habits\/([\w-]+)$/);
  if (hm && (m === 'PATCH' || m === 'DELETE')) {
    const h = await env.DB.prepare('SELECT * FROM habits WHERE id = ? AND user_id = ?').bind(hm[1], me.id).first();
    if (!h) throw new HttpError(404, 'Habit not found.');
    if (m === 'DELETE') {
      if (h.created_day >= today) {
        await env.DB.batch([
          env.DB.prepare('DELETE FROM checkins WHERE habit_id = ?').bind(h.id),
          env.DB.prepare('DELETE FROM habits WHERE id = ?').bind(h.id),
        ]);
      } else {
        await env.DB.prepare('UPDATE habits SET archived_day = ? WHERE id = ?').bind(today, h.id).run();
      }
    } else {
      const b = await body(req);
      const name = b.name !== undefined ? cleanName(b.name, 60) || h.name : h.name;
      const freq = FREQS.includes(b.freq) ? b.freq : h.freq;
      const due = b.dueTime === null ? null : /^\d\d:\d\d$/.test(b.dueTime || '') ? b.dueTime : h.due_time;
      await env.DB.prepare('UPDATE habits SET name = ?, freq = ?, due_time = ? WHERE id = ?').bind(name, freq, due, h.id).run();
    }
    return buildState(env, me, gsel);
  }

  if (m === 'POST' && path === '/api/checkin') {
    const b = await body(req);
    const h = await env.DB.prepare('SELECT * FROM habits WHERE id = ? AND user_id = ?').bind(b.habitId, me.id).first();
    if (!h || (h.archived_day && h.archived_day <= today)) throw new HttpError(404, 'Habit not found.');
    const before = await buildState(env, me, gsel);
    if (b.done) {
      await env.DB.prepare('INSERT OR IGNORE INTO checkins (habit_id, user_id, day, created_at) VALUES (?, ?, ?, ?)').bind(h.id, me.id, today, Date.now()).run();
    } else {
      await env.DB.prepare('DELETE FROM checkins WHERE habit_id = ? AND day = ?').bind(h.id, today).run();
    }
    const after = await buildState(env, me, gsel);
    const events = {
      levelUp: after.tree.index > before.tree.index ? after.tree : null,
      sharedLevelUp: after.garden && before.garden && after.garden.shared.tree.index > before.garden.shared.tree.index ? after.garden.shared.tree : null,
      dayComplete: after.todayStatus.complete && !before.todayStatus.complete,
      revived: after.todayStatus.complete && !before.todayStatus.complete && (before.health === 'wilting' || before.health === 'dropping'),
    };
    if (events.dayComplete && after.gardens.length && (await countEvents(env, me.id, today, 'day_done')) === 0) {
      await logEvent(env, me.id, today, 'day_done');
      ctx.waitUntil((async () => {
        const friends = (await env.DB.prepare(
          'SELECT DISTINCT u.* FROM garden_members a JOIN garden_members b ON b.garden_id = a.garden_id JOIN users u ON u.id = b.user_id WHERE a.user_id = ? AND b.user_id != ?'
        ).bind(me.id, me.id).all()).results;
        if (!friends.length) return;
        for (const fc of await computeFor(env, friends)) {
          const o = { id: fc.user.id, today: fc.result.today };
          if (o.today.complete || o.today.total === 0) continue;
          await pushToUser(env, o.id, { title: 'Grove', body: `${me.name} just checked in. You got this — your turn when you're ready.`, tag: 'daydone-' + me.id, url: './' });
        }
      })());
    }
    return { state: after, events };
  }

  if (m === 'POST' && path === '/api/nudge') {
    const b = await body(req);
    const kind = b.kind === 'cheer' ? 'cheer' : 'nudge';
    const target = await env.DB.prepare(
      'SELECT u.* FROM users u JOIN garden_members b ON b.user_id = u.id JOIN garden_members a ON a.garden_id = b.garden_id AND a.user_id = ? WHERE u.id = ? LIMIT 1'
    ).bind(me.id, b.toUserId).first();
    if (!target || target.id === me.id) throw bad('That person isn’t in your garden.');
    const targetDay = localNow(target.tz);
    // Caps count everything the recipient gets today, from the whole garden.
    const used = (await env.DB.prepare('SELECT COUNT(*) AS n FROM events WHERE day = ? AND kind = ? AND ref = ?')
      .bind(targetDay.day, kind, target.id).first()).n;
    const cap = kind === 'cheer' ? CHEERS_PER_DAY : NUDGES_PER_DAY;
    if (used >= cap) throw bad(kind === 'cheer'
      ? `${target.name} has had their cheers for today.`
      : `${target.name} has had their nudges for today. A cheer still works.`);
    if (kind === 'nudge' && targetDay.time < NUDGE_EARLIEST) {
      throw bad(`It's still morning for ${target.name}. Send a cheer now, or nudge after midday.`);
    }
    await logEvent(env, me.id, targetDay.day, kind, target.id);
    const delivered = await pushToUser(env, target.id, kind === 'cheer'
      ? { title: `${me.name} is rooting for you`, body: 'Keep going — you got this.', tag: 'cheer', url: './' }
      : { title: `${me.name} is cheering you on`, body: "You got this — there's still time to check in today.", tag: 'nudge', url: './' });
    return { delivered, left: cap - used - 1, state: await buildState(env, me, gsel) };
  }

  if (m === 'POST' && path === '/api/push/subscribe') {
    const s = (await body(req)).subscription || {};
    if (!s.endpoint || !s.keys || !s.keys.p256dh || !s.keys.auth) throw bad('Invalid push subscription.');
    await env.DB.prepare(
      'INSERT INTO push_subs (endpoint, user_id, p256dh, auth, created_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(endpoint) DO UPDATE SET user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth'
    ).bind(s.endpoint, me.id, s.keys.p256dh, s.keys.auth, Date.now()).run();
    return { ok: true };
  }
  if (m === 'POST' && path === '/api/push/unsubscribe') {
    const e = (await body(req)).endpoint;
    await env.DB.prepare('DELETE FROM push_subs WHERE endpoint = ? AND user_id = ?').bind(e || '', me.id).run();
    return { ok: true };
  }
  if (m === 'POST' && path === '/api/push/test') {
    const delivered = await pushToUser(env, me.id, { title: 'Grove', body: 'Notifications are working. 🌱', tag: 'test', url: './' });
    return { delivered };
  }

  throw new HttpError(404, 'Not found.');
}

// ---------- scheduled reminders (runs on the cron in wrangler.toml) ----------
async function runCron(env) {
  const users = (await env.DB.prepare('SELECT * FROM users').all()).results;
  if (!users.length) return;
  const withPush = new Set((await env.DB.prepare('SELECT DISTINCT user_id FROM push_subs').all()).results.map((r) => r.user_id));
  const computed = await computeFor(env, users);
  for (const c of computed) {
    const t = c.result.today;
    if (t.complete || !t.earliestDue) continue;
    // Remind the person once, when their earliest unfinished habit is due.
    // Friends are never auto-alerted; encouragement comes from people
    // (cheers, nudges, and the "just checked in" message), not a robot.
    if (withPush.has(c.user.id) && t.earliestDue <= c.time && (await countEvents(env, c.user.id, c.today, 'reminder')) === 0) {
      await logEvent(env, c.user.id, c.today, 'reminder');
      const left = t.total - t.done;
      await pushToUser(env, c.user.id, {
        title: 'Your tree is getting thirsty',
        body: `${left} habit${left === 1 ? '' : 's'} left today. Check in to water it.`,
        tag: 'reminder', url: './',
      });
    }
  }
  // Keep the events table small.
  await env.DB.prepare('DELETE FROM events WHERE created_at < ?').bind(Date.now() - 14 * 864e5).run();
}

export default {
  async fetch(req, env, ctx) {
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: corsHeaders(req, env) });
    try {
      return json(await route(req, env, ctx), 200, req, env);
    } catch (e) {
      if (!e.status) console.log('error', e.stack || e.message);
      return json({ error: e.status ? e.message : 'Something went wrong on the server.' }, e.status || 500, req, env);
    }
  },
  async scheduled(event, env, ctx) {
    ctx.waitUntil(runCron(env));
  },
};
