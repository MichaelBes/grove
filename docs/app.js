/* Grove — front end (plain JavaScript, no build step). */
(() => {
'use strict';

const CFG = window.GROVE_CONFIG || {};
const API = String(CFG.API_URL || '').replace(/\/+$/, '');
const app = document.getElementById('app');

// ---------- small helpers ----------
const LS = {
  get(k, d) { try { const v = localStorage.getItem('grove.' + k); return v === null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem('grove.' + k, JSON.stringify(v)); } catch {} },
  del(k) { try { localStorage.removeItem('grove.' + k); } catch {} },
};
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const $ = (s, r = document) => r.querySelector(s);
const isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const standalone = window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const tz = (() => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone; } catch { return 'America/Chicago'; } })();

let token = LS.get('token', null);
let S = null;                 // latest state from the server
let view = (location.hash || '#tree').slice(1);
let ui = { addTab: 'suggested', draft: null, onboardStep: 'name', busy: false, justSignedUp: false, transferCode: null, adminCode: null, sel: null , gid: null, gardenForm: false};
ui.gid = LS.get('garden', null);

function toast(msg, ms = 2600) {
  const t = $('#toast');
  t.textContent = msg; t.classList.add('show');
  clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.remove('show'), ms);
}

async function api(path, method = 'GET', data) {
  if (!API || API.includes('REPLACE_')) throw new Error('The app isn’t connected to its server yet (API_URL in config.js).');
  let res;
  try {
    const gq = ui.gid ? `${path.includes('?') ? '&' : '?'}g=${encodeURIComponent(ui.gid)}` : '';
    res = await fetch(API + '/api' + path + gq, {
      method,
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
      body: data ? JSON.stringify(data) : undefined,
    });
  } catch { throw new Error('Can’t reach Grove. Check your internet connection.'); }
  let j = {};
  try { j = await res.json(); } catch {}
  if (res.status === 401 && token && path !== '/state') { signOut(true); }
  if (!res.ok) { const e = new Error(j.error || 'Something went wrong.'); e.status = res.status; throw e; }
  return j;
}

// ---------- feedback: sound + vibration ----------
let ac = null;
function tone(notes) {
  if (!LS.get('sound', true)) return;
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    // "ambient" follows the iPhone silent switch and mixes with music instead of pausing it.
    if ('audioSession' in navigator) navigator.audioSession.type = 'ambient';
    ac = ac || new Ctx();
    if (ac.state === 'suspended') ac.resume();
    const now = ac.currentTime;
    for (const [f, t, d, v = 0.15] of notes) {
      const o = ac.createOscillator(), g = ac.createGain();
      o.type = 'sine';
      o.frequency.setValueAtTime(f, now + t);
      g.gain.setValueAtTime(0.0001, now + t);
      g.gain.exponentialRampToValueAtTime(v, now + t + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, now + t + d);
      o.connect(g); g.connect(ac.destination);
      o.start(now + t); o.stop(now + t + d + 0.05);
    }
  } catch {}
}
const SOUNDS = {
  plink: [[988, 0, 0.14], [1319, 0.07, 0.24]],
  levelup: [[523, 0, 0.35], [659, 0.12, 0.35], [784, 0.24, 0.35], [1047, 0.36, 0.7]],
  revive: [[659, 0, 0.3], [784, 0.1, 0.3], [1047, 0.2, 0.6]],
  nudge: [[1568, 0, 0.3, 0.1], [1568, 0.18, 0.35, 0.1]],
  tick: [[2200, 0, 0.04, 0.06]],
};
const sound = (k) => tone(SOUNDS[k]);
function haptic(p) { try { if (navigator.vibrate) navigator.vibrate(p); } catch {} }

// ---------- tree drawings ----------
const PAL = {
  healthy: ['#3F8F5C', '#4FA36B', '#2F7D4F', '#5BB37A'],
  thirsty: ['#6F9B57', '#82AA62', '#5E8A4C', '#93B86E'],
  wilting: ['#B9A24E', '#C99A45', '#A8984A', '#C4AE5C'],
  dropping: ['#B08A44', '#BF8A3E', '#9C8644', '#B99A52'],
};
const GROUND = { healthy: '#C9DCC3', thirsty: '#D3DCC0', wilting: '#E8CFA8', dropping: '#E3C59C' };
const CANOPY = {
  sapling: [[100, 62, 38, 0], [70, 80, 26, 1], [130, 82, 26, 2], [104, 38, 22, 3]],
  young: [[100, 56, 42, 0], [60, 78, 30, 1], [140, 80, 30, 2], [74, 40, 24, 1], [128, 40, 24, 0], [100, 22, 24, 3]],
  full: [[100, 52, 46, 0], [54, 76, 34, 1], [146, 78, 34, 2], [66, 36, 28, 1], [134, 36, 28, 0], [100, 14, 28, 3], [32, 102, 20, 2], [168, 104, 20, 1]],
};
const TRUNK = {
  sapling: '<path d="M100 156 C100 132 98 112 100 86" stroke="#7A5A3A" stroke-width="7" stroke-linecap="round" fill="none"/><path d="M100 118 C112 110 120 102 124 94" stroke="#7A5A3A" stroke-width="4" stroke-linecap="round" fill="none"/>',
  young: '<path d="M100 156 C100 128 98 104 100 78" stroke="#7A5A3A" stroke-width="10" stroke-linecap="round" fill="none"/><path d="M100 112 C86 104 78 96 72 86M100 104 C114 96 122 88 128 80" stroke="#7A5A3A" stroke-width="5" stroke-linecap="round" fill="none"/>',
  full: '<path d="M100 156 C100 126 97 100 100 70" stroke="#7A5A3A" stroke-width="13" stroke-linecap="round" fill="none"/><path d="M100 116 C82 106 70 98 60 86M100 106 C118 96 130 88 140 78M99 92 C90 84 84 74 82 64" stroke="#7A5A3A" stroke-width="6" stroke-linecap="round" fill="none"/>',
};

function treeParts(stage, health = 'healthy', groundColor) {
  const p = PAL[health] || PAL.healthy;
  const wilt = health === 'wilting' || health === 'dropping';
  let inner = '';
  if (stage === 'seed') {
    inner = `<ellipse cx="100" cy="150" rx="34" ry="10" fill="#8A6A48"/><ellipse cx="100" cy="143" rx="9" ry="7" fill="#6E5034"/>
      <path d="M100 138 C100 130 104 126 110 123" stroke="${p[1]}" stroke-width="4" fill="none" stroke-linecap="round"/>
      <ellipse cx="114" cy="121" rx="8" ry="4.5" fill="${p[3]}" transform="rotate(-25 114 121)"/>`;
  } else if (stage === 'sprout') {
    inner = `<path d="M100 156 C100 140 99 128 100 110" stroke="#7A5A3A" stroke-width="4" stroke-linecap="round" fill="none"/>
      <ellipse cx="86" cy="114" rx="15" ry="7.5" fill="${p[1]}" transform="rotate(25 86 114)"/>
      <ellipse cx="114" cy="106" rx="17" ry="8.5" fill="${p[3]}" transform="rotate(-25 114 106)"/>
      <ellipse cx="100" cy="98" rx="7" ry="11" fill="${p[0]}"/>`;
  } else {
    let circles = CANOPY[stage] || CANOPY.sapling;
    if (health === 'dropping') circles = circles.slice(0, Math.max(3, circles.length - 2));
    inner = TRUNK[stage] + circles.map(([x, y, r, c]) => `<circle cx="${x}" cy="${y}" r="${r}" fill="${p[c]}"/>`).join('');
    if (stage === 'full' && health === 'healthy') {
      inner += [[78, 48], [124, 62], [100, 30], [60, 82], [146, 92]].map(([x, y]) => `<circle cx="${x}" cy="${y}" r="5" fill="#E08A2E"/>`).join('');
    }
  }
  const ground = `<ellipse cx="100" cy="156" rx="${stage === 'seed' ? 50 : stage === 'sprout' ? 56 : 76}" ry="10" fill="${groundColor || GROUND[health] || GROUND.healthy}"/>`;
  const fallen = wilt ? `<ellipse cx="56" cy="152" rx="8" ry="4" fill="#C98A3A"/><ellipse cx="148" cy="154" rx="7" ry="3.5" fill="#B8762E"/>${health === 'dropping' ? '<ellipse cx="72" cy="158" rx="6" ry="3" fill="#C98A3A"/><ellipse cx="128" cy="159" rx="6" ry="3" fill="#B8762E"/>' : ''}` : '';
  const falling = wilt && stage !== 'seed'
    ? `<ellipse class="leaf" cx="96" cy="96" rx="6" ry="3" fill="#C98A3A" style="animation-delay:.4s"/><ellipse class="leaf" cx="138" cy="104" rx="5" ry="2.5" fill="#B8762E" style="animation-delay:1.8s;animation-duration:3.8s"/><ellipse class="leaf" cx="118" cy="86" rx="5" ry="2.5" fill="#C99A45" style="animation-delay:3s;animation-duration:4.2s"/>`
    : '';
  return `${ground}${fallen}<g class="${wilt ? 'droop' : 'sway'}"><g class="gpuff">${inner}</g></g>${falling}`;
}
function treeSVG(stage, health = 'healthy', cls = '') {
  return `<svg class="${cls}" viewBox="0 0 200 170" aria-hidden="true">${treeParts(stage, health)}</svg>`;
}

const STAR = '<svg width="18" height="18" viewBox="0 0 24 24"><path d="M12 2l2.2 7.8L22 12l-7.8 2.2L12 22l-2.2-7.8L2 12l7.8-2.2z" fill="#E0B23A"/></svg>';
const CAN = '<svg width="64" height="46" viewBox="0 0 64 46"><path d="M18 14h28v22a5 5 0 0 1-5 5H23a5 5 0 0 1-5-5z" fill="#5E86A6"/><rect x="16" y="11" width="32" height="5" rx="2.5" fill="#4D7493"/><path d="M46 18c11 0 11 15 0 15" stroke="#4D7493" stroke-width="4" fill="none" stroke-linecap="round"/><path d="M19 26 L5 15" stroke="#5E86A6" stroke-width="5" stroke-linecap="round"/><circle cx="4" cy="14" r="4" fill="#4D7493"/></svg>';

function waterTree() {
  const wrap = $('#treeWrap');
  if (!wrap) return;
  const old = wrap.querySelector('.water'); if (old) old.remove();
  const w = document.createElement('div');
  w.className = 'water';
  w.innerHTML = `<div class="can">${CAN}</div>
    <span class="drop" style="left:52%;top:20%;animation-delay:.5s"></span>
    <span class="drop" style="left:56.5%;top:17%;animation-delay:.65s"></span>
    <span class="drop" style="left:48%;top:23%;animation-delay:.8s"></span>
    <div class="spk" style="left:22%;top:19%;animation-delay:1.2s">${STAR}</div>
    <div class="spk" style="left:75%;top:40%;animation-delay:1.35s;transform:scale(.8)">${STAR}</div>`;
  if (/seed|sprout/.test(wrap.dataset.keep || '')) w.style.transform = 'translateY(36%)';
  wrap.appendChild(w);
  const g = wrap.querySelector('.gpuff');
  if (g) { g.classList.remove('puff'); g.getBoundingClientRect(); g.classList.add('puff'); }
  setTimeout(() => { w.remove(); g && g.classList.remove('puff'); }, 2200);
}

function celebrate({ kicker, title, text, stage }) {
  haptic([30, 60, 30, 60, 120]);
  sound('levelup');
  const cols = ['#5BB37A', '#8FD19E', '#E0B23A', '#4FA36B', '#B7E4C2', '#F0C75E'];
  const burst = Array.from({ length: 14 }, (_, i) =>
    `<div style="transform:rotate(${i * (360 / 14) + 8}deg)"><span style="background:${cols[i % 6]};animation-delay:${(0.45 + (i % 3) * 0.08).toFixed(2)}s"></span></div>`).join('');
  const o = document.createElement('div');
  o.className = 'overlay';
  o.setAttribute('role', 'dialog');
  o.setAttribute('aria-label', title);
  o.innerHTML = `<div class="tw"><div class="glow"></div><div class="burst">${burst}</div>${treeSVG(stage, 'healthy', 'main')}</div>
    <div class="k">${esc(kicker)}</div><h2 class="ofs">${esc(title)}</h2><p>${esc(text)}</p>
    <button class="btn">Keep growing</button>`;
  o.querySelector('button').onclick = () => o.remove();
  document.body.appendChild(o);
}

// ---------- icons ----------
const ICON = {
  tree: '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="9" r="6"/><path d="M12 15v7"/></svg>',
  garden: '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="8" cy="8" r="4"/><circle cx="17" cy="9" r="3"/><path d="M2 20c0-3.5 2.7-6 6-6s6 2.5 6 6"/><path d="M15 14.5c3 0 6 2 6 5.5"/></svg>',
  add: '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 8v8M8 12h8"/></svg>',
  me: '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="8" r="4"/><path d="M4 21c0-4 3.6-7 8-7s8 3 8 7"/></svg>',
  check: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12l5 5 9-10"/></svg>',
  plus: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>',
  bell: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" style="transform-origin:50% 10%"><path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.9 1.9 0 0 0 3.4 0"/></svg>',
};

// ---------- presets ----------
const PRESETS = {
  Spiritual: [
    { key: 'prayer-morning', name: 'Morning prayer', freq: 'daily', due: '09:00', sub: 'Your own prayer rule' },
    { key: 'prayer-night', name: 'Prayer before bed', freq: 'daily', due: '22:00', sub: 'Your own prayer rule' },
    { key: 'psalm', name: 'A Psalm a day', freq: 'daily', due: '21:00', sub: 'Every day' },
    { key: 'book', name: 'Spiritual book, one chapter', freq: 'daily', due: '21:00', sub: 'You choose the book' },
    { key: 'synaxarium', name: 'Synaxarium of the day', freq: 'daily', due: '21:00', sub: 'Every day' },
  ],
  Productivity: [
    { key: 'deep-work', name: 'Deep work, 2 hours', freq: 'weekdays', due: '17:00', sub: 'Weekdays' },
    { key: 'no-phone', name: 'No phone before 9 AM', freq: 'daily', due: '09:00', sub: 'Every day' },
    { key: 'no-scroll', name: 'No social media scrolling', freq: 'daily', due: '21:00', sub: 'Every day' },
    { key: 'exercise', name: 'Exercise', freq: 'weekly3', due: '20:00', sub: '3 times a week' },
    { key: 'read', name: 'Read 20 pages', freq: 'daily', due: '21:00', sub: 'Every day' },
    { key: 'bed', name: 'In bed by 11 PM', freq: 'daily', due: '23:00', sub: 'Every day' },
  ],
};
const perWeek = (f) => { const m = /^weekly(\d)$/.exec(f || ''); return m ? +m[1] : null; };
const freqLabel = (f) => f === 'daily' ? 'Every day' : f === 'weekdays' ? 'Weekdays' : perWeek(f) ? `${perWeek(f)}× a week` : '';
function fmtTime(hhmm) {
  if (!hhmm) return '';
  const [h, m] = hhmm.split(':').map(Number);
  return `${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
}
function greeting() {
  const h = new Date().getHours();
  return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
}

// ---------- rendering ----------
function nav() {
  const t = (id, label, icon) => `<a href="#${id}" class="${view === id ? 'on' : ''}" aria-current="${view === id ? 'page' : 'false'}">${ICON[icon]}${label}</a>`;
  return `<nav class="tabs">${t('tree', 'My tree', 'tree')}${t('garden', 'Garden', 'garden')}${t('add', 'Add habit', 'add')}${t('me', 'You', 'me')}</nav>`;
}

function render() {
  // Keep the tree drawing in place across re-renders so running animations aren't cut off.
  if (S && S.gardens) { ui.gid = S.garden ? S.garden.id : null; if (ui.gid) LS.set('garden', ui.gid); else LS.del('garden'); }
  const keep = {};
  app.querySelectorAll('[data-keep]').forEach((el) => { keep[el.dataset.keep] = el; });
  if (ui.justSignedUp && token) app.innerHTML = renderSaveKey();
  else if (!token) app.innerHTML = renderOnboarding();
  else if (!S) app.innerHTML = '<div class="boot">Loading…</div>';
  else {
    const pages = { tree: renderTree, garden: renderGarden, add: renderAdd, me: renderMe };
    app.innerHTML = (pages[view] || renderTree)() + nav();
  }
  app.querySelectorAll('[data-keep]').forEach((el) => { const o = keep[el.dataset.keep]; if (o) el.replaceWith(o); });
  bind();
}

function stageLine(tree, streak) {
  const parts = [`${streak}-day streak`];
  if (tree.treesGrown > 0) parts.push(`${tree.treesGrown} tree${tree.treesGrown === 1 ? '' : 's'} grown`);
  const left = Math.round(tree.toNext * 10) / 10;
  parts.push(`${left} more growth to ${tree.nextName || 'the next tree'}`);
  return parts.join(' · ');
}
function healthLine(health, today) {
  if (health === 'wilting') return 'Wilting — you missed a day. Check in to revive it.';
  if (health === 'dropping') return 'Dropping leaves — it’s been a few days. Check in to bring it back.';
  if (health === 'thirsty') return 'Getting thirsty — something’s due.';
  return null;
}

function invitesBanner() {
  if (!S.invites || !S.invites.length) return '';
  return S.invites.map((h) => `<div class="banner"><b>${esc(h.invitedBy || 'A friend')}</b> invited you to a shared habit${h.gardenName ? ` in <b>${esc(h.gardenName)}</b>` : ''}: <b>${esc(h.name)}</b> (${freqLabel(h.freq)}${h.dueTime ? ', by ' + fmtTime(h.dueTime) : ''}). Join only if it fits your life.
    <div style="display:flex;gap:8px;margin-top:10px"><button class="btn small" data-accept="${h.id}">Join habit</button><button class="btn small ghost" data-decline="${h.id}">No thanks</button></div></div>`).join('');
}

function renderTree() {
  const t = S.tree, h = S.health, st = S.todayStatus;
  const warn = h === 'wilting' || h === 'dropping';
  const hl = healthLine(h, st);
  const habits = [...S.habits].sort((a, b) => b.requiredToday - a.requiredToday);
  const rows = habits.map((x) => {
    const sub = perWeek(x.freq)
      ? `${Math.min(perWeek(x.freq), x.weekCount || 0)} of ${perWeek(x.freq)} this week`
      : `${freqLabel(x.freq)}${x.dueTime ? ' · by ' + fmtTime(x.dueTime) : ''}${!x.requiredToday ? ' · not today' : ''}`;
    return `<div class="habit">
      <button class="check" data-check="${x.id}" aria-label="${x.doneToday ? 'Uncheck' : 'Check off'} ${esc(x.name)}">${x.doneToday ? `<span class="fill">${ICON.check}</span>` : '<span class="ring"></span>'}</button>
      <div class="t"><div class="n">${esc(x.name)}</div><div class="s">${sub}</div></div>
      ${x.sharedKey ? '<span class="tag">Shared</span>' : ''}</div>`;
  }).join('');
  return `<div class="page">
    <div class="sm">${new Date().toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })}</div>
    <h1>${greeting()}, ${esc(S.me.name)}</h1>${invitesBanner()}
    <div class="tree-card ${warn ? 'warn' : ''}">
      <div class="tree-wrap" id="treeWrap" data-keep="tree-${t.key}-${h}">${treeSVG(t.key, h)}</div>
      <div class="stage">${esc(t.name)}</div>
      <div class="stage-sub">${esc(hl || stageLine(t, S.streak))}</div>
      <div class="bar"><div style="width:${Math.round(t.progress * 100)}%"></div></div>
    </div>
    <div class="section">
      <div class="row-between"><h2>Today</h2><div class="sm">${st.done} of ${st.total} done</div></div>
      ${S.habits.length ? `<div class="list">${rows}</div>` : `<div class="empty">No habits yet.<br><a href="#add">Add your first habit</a> to plant your tree.</div>`}
    </div>
  </div>`;
}

function memberStatus(m) {
  if (m.today.total === 0) return 'No habits yet';
  if (m.today.complete) return 'All done today';
  if (m.health === 'wilting') return 'Wilting — missed a day';
  if (m.health === 'dropping') return 'Dropping leaves';
  if (m.health === 'thirsty') return 'Getting thirsty';
  return `${m.today.done} of ${m.today.total} today`;
}

// ---------- forest garden ----------
const SLOTS = [[88, 430, 0.78], [302, 440, 0.74], [196, 508, 0.72], [44, 520, 0.6], [348, 522, 0.6], [124, 566, 0.6], [270, 570, 0.6], [196, 590, 0.52]];
const SHARED_SPOT = [195, 318, 1.05];
const isNight = () => { const h = new Date().getHours(); return h >= 19 || h < 6; };
const FLOWER_SPOTS = [[52, 160], [148, 160], [70, 167], [130, 167], [36, 165], [164, 165]];
const BLOOMS = ['#F2B8C6', '#FFFFFF', '#B9D7F2', '#F2B8C6', '#FFFFFF', '#B9D7F2'];

function forestPalette(night) {
  return night ? {
    sky: '#1E2B44', far: '#2B4744', mid: '#30554A', ground: '#3A6550', bush: '#24403B', stone: '#5E7568', shadow: '#2E5242',
    ink: '#F1F5EF', sub: '#C7D4CA', chip: 'rgba(255,255,255,.14)', tag: 'rgba(23,34,27,.82)', tagInk: '#F1F5EF',
  } : {
    sky: '#DCEBEF', far: '#C4DDBE', mid: '#ADD0A2', ground: '#9CC690', bush: '#A6CB9B', stone: '#E9E1CC', shadow: '#86B37A',
    ink: '#1E2A22', sub: '#45544A', chip: 'rgba(255,255,255,.75)', tag: 'rgba(255,255,255,.92)', tagInk: '#1E2A22',
  };
}

function placedMembers(g) {
  if (g.solo) return [{ m: g.members[0], x: 195, y: 446, s: 1.0 }];
  const ms = [...g.members].sort((a, b) => (b.isMe - a.isMe));
  return ms.slice(0, SLOTS.length).map((m, i) => ({ m, x: SLOTS[i][0], y: SLOTS[i][1], s: SLOTS[i][2] }));
}

const VB_TOP = 110, VB_H = 490; // the part of the 390×600 scene shown in the garden card

function gardenBar(g) {
  const list = S.gardens || [];
  const canAdd = list.length < (S.maxGardens || 5);
  if (list.length < 2 && !canAdd) return '';
  return `<div class="gbar" role="tablist" aria-label="Your gardens">${list.map((x) => `<button class="gchip ${x.id === g.id ? 'on' : ''}" role="tab" aria-selected="${x.id === g.id}" data-garden="${x.id}">${esc(x.name)}</button>`).join('')}${canAdd ? '<button class="gchip add" data-act="new-garden">+ Garden</button>' : ''}</div>`;
}

function forestScene(g, night) {
  const c = forestPalette(night);
  const sh = g.shared;
  const placed = placedMembers(g);
  const pos = (x, y, s) => `translate(${(x - 100 * s).toFixed(1)},${(y - 156 * s).toFixed(1)}) scale(${s})`;
  let svg = `<rect y="${VB_TOP}" width="390" height="${VB_H}" fill="${c.sky}"/>`;
  if (night) {
    svg += [[24, 130], [70, 166], [120, 122], [160, 150], [210, 128], [250, 170], [34, 190], [110, 186], [200, 196], [262, 118], [372, 140], [300, 200]]
      .map(([x, y], i) => `<circle cx="${x}" cy="${y}" r="1.6" fill="#F3EBC8" opacity="${i % 3 ? 0.6 : 1}"/>`).join('');
    svg += `<circle cx="330" cy="160" r="24" fill="#F3EBC8"/><circle cx="319" cy="151" r="22" fill="${c.sky}"/>`;
  } else {
    svg += `<circle cx="330" cy="162" r="26" fill="#F6D98A"/><g class="cloud"><rect x="40" y="166" width="70" height="22" rx="11" fill="#fff" opacity=".85"/><rect x="54" y="154" width="40" height="22" rx="11" fill="#fff" opacity=".85"/></g>`;
  }
  svg += `<path d="M0 250 Q 100 196 200 238 T 390 218 V600 H0Z" fill="${c.far}"/>
    <circle cx="40" cy="236" r="16" fill="${c.bush}"/><circle cx="62" cy="232" r="12" fill="${c.bush}"/><circle cx="352" cy="214" r="15" fill="${c.bush}"/><circle cx="372" cy="220" r="11" fill="${c.bush}"/>
    <path d="M0 300 Q 120 256 232 298 T 390 288 V600 H0Z" fill="${c.mid}"/>
    <path d="M0 360 Q 195 326 390 360 V600 H0Z" fill="${c.ground}"/>
    <ellipse cx="150" cy="392" rx="9" ry="3.5" fill="${c.stone}"/><ellipse cx="236" cy="396" rx="10" ry="4" fill="${c.stone}"/>`;
  if (ui.sel) {
    const p = ui.sel === 'shared' ? { x: SHARED_SPOT[0], y: SHARED_SPOT[1], w: 90 } : (() => { const f = placed.find((q) => q.m.id === ui.sel); return f ? { x: f.x, y: f.y, w: 52 * f.s / 0.74 } : null; })();
    if (p) svg += `<ellipse class="ring" cx="${p.x}" cy="${p.y}" rx="${p.w.toFixed(0)}" ry="11" fill="none" stroke="#fff" stroke-width="3"/>`;
  }
  if (!g.solo) svg += `<g transform="${pos(...SHARED_SPOT)}">${treeParts(sh.tree.key, sh.health, c.shadow)}</g>`;
  // Draw back to front so nearer trees overlap farther ones.
  [...placed].sort((a, b) => a.y - b.y).forEach(({ m, x, y, s }) => {
    const health = m.today.complete ? 'healthy' : m.health;
    const total = Math.min(FLOWER_SPOTS.length, m.today.total);
    const flowers = FLOWER_SPOTS.slice(0, total).map(([fx, fy], i) => i < m.today.done
      ? `<circle cx="${fx}" cy="${fy}" r="6" fill="${BLOOMS[i]}"/><circle cx="${fx}" cy="${fy}" r="2.5" fill="#E0B23A"/>`
      : `<circle cx="${fx}" cy="${fy + 3}" r="4" fill="#9AA58F"/>`).join('');
    const flies = night && m.today.complete
      ? [[60, 60], [140, 70], [100, 30]].map(([fx, fy], i) => `<circle class="fly" cx="${fx}" cy="${fy}" r="4" fill="#F6E27A" style="animation-delay:${(i * 0.6).toFixed(1)}s"/>`).join('')
      : '';
    svg += `<g transform="${pos(x, y, s)}">${treeParts(m.tree.key, health, health === 'wilting' || health === 'dropping' ? (night ? '#4E5A3E' : '#B9B27C') : c.shadow)}${flowers}${flies}</g>`;
  });
  const pct = (v, of) => `${(v / of * 100).toFixed(2)}%`;
  const pctY = (v) => `${((v - VB_TOP) / VB_H * 100).toFixed(2)}%`;
  const dot = (m) => m.today.total === 0 ? '#9AA58F' : m.today.complete ? '#2F9D5F' : '#D9822B';
  const tags = placed.map(({ m, x, y }) => `<span class="ftag" style="left:${pct(x, 390)};top:${pctY(y + 12)};background:${c.tag};color:${c.tagInk}"><i style="background:${dot(m)}"></i>${m.isMe ? 'You' : esc(m.name)}</span>`).join('')
    + (g.solo ? '' : `<span class="ftag" style="left:${pct(SHARED_SPOT[0], 390)};top:${pctY(SHARED_SPOT[1] + 16)};background:${c.tag};color:${c.tagInk}">Shared tree · ${esc(sh.tree.name)}</span>`);
  const hit = (id, x, y, w, h, label) => `<button class="fhit" data-sel="${id}" aria-label="${esc(label)}" style="left:${pct(x - w / 2, 390)};top:${pctY(y - h)};width:${pct(w, 390)};height:${pct(h + 14, VB_H)}"></button>`;
  const hits = (g.solo ? '' : hit('shared', SHARED_SPOT[0], SHARED_SPOT[1], 190, 190, 'Shared tree details'))
    + placed.map(({ m, x, y, s }) => hit(m.id, x, y, 170 * s, 160 * s, `${m.isMe ? 'Your' : m.name + '’s'} tree details`)).join('');
  const done = g.members.filter((m) => m.today.complete).length;
  return `<div class="ghead">
    <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:12px">
      <div style="min-width:0"><div class="sm">${night ? 'Evening · ' : ''}${g.solo ? 'Just you for now' : `${g.members.length} growing together`}</div><h1>${esc(g.name)}</h1></div>
      ${g.solo ? `<div class="fchip">${S.streak}-day<br>streak</div>` : `<div class="fchip">${sh.streak} day${sh.streak === 1 ? '' : 's'}<br>together</div>`}</div>
    ${gardenBar(g)}
  </div>
  <div class="forest">
    <svg viewBox="0 ${VB_TOP} 390 ${VB_H}" preserveAspectRatio="xMidYMid slice" aria-hidden="true">${svg}</svg>
    ${tags}${hits}
  </div>
  ${g.solo ? `<div class="page" style="padding-top:16px">
    <div class="card" style="text-align:center;padding:18px">
      <div class="ofs" style="font-size:20px;font-weight:600">Grow with friends</div>
      <div class="hint" style="margin:6px 0 14px;font-size:14px">Start a garden and share its code, or join a friend’s. Your trees will grow side by side, with a shared tree in the middle that grows when everyone shows up.</div>
      <button class="btn" data-act="new-garden">Start or join a garden</button>
    </div>
    <div class="hint" style="text-align:center;margin-top:10px">Tap your tree to see today’s habits</div>
  </div>` : `<div class="page" style="padding-top:16px">
    <div class="row-between"><h2>Today in the garden</h2><div class="sm">${done} of ${g.members.length} done</div></div>
    <div class="fsum">${g.members.map((m) => `<button class="fpill ${!m.today.complete && m.today.total ? 'warn' : ''}" data-sel="${m.id}"><b>${m.isMe ? 'You' : esc(m.name)}</b> · ${esc(memberStatus(m))}</button>`).join('')}</div>
    <div class="hint" style="text-align:center;margin-top:10px">Tap any tree to see how they’re doing</div>
    ${g.members.length < 2 ? `<div class="banner">Invite a friend so your garden can grow. Share the code below.</div>` : ''}
    <div class="section card" style="text-align:center">
      <div class="sm">Invite code</div><div class="code">${esc(g.inviteCode)}</div>
      <div class="hint" style="margin-bottom:10px">Friends enter this in Grove → Garden → Join a garden.</div>
      <button class="btn ghost small" data-act="share-invite">Share invite</button>
    </div>
`}
  </div>`;
}

function sheetFor(g) {
  if (!ui.sel) return '';
  const check = '<span class="sk done">' + ICON.check.replace('width="16" height="16"', 'width="12" height="12"') + '</span>';
  const ring = '<span class="sk"></span>';
  let title, stage, stats, rows, actions = '';
  if (ui.sel === 'shared') {
    const sh = g.shared;
    const done = g.members.filter((m) => m.today.complete).length;
    title = 'Shared tree';
    stage = `${sh.tree.name} · grows as the garden shows up together`;
    stats = [['Together', `${sh.streak} day${sh.streak === 1 ? '' : 's'}`], ['Today', `${done} of ${g.members.length}`], ['Next stage', `${Math.round(sh.tree.toNext * 10) / 10} growth`] ];
    const keys = {};
    g.members.forEach((m) => m.habits.forEach((h) => { if (h.sharedKey) (keys[h.sharedKey] = keys[h.sharedKey] || { name: h.name, who: [] }).who.push({ name: m.isMe ? 'You' : m.name, done: h.doneToday }); }));
    rows = g.members.map((m) => `<div class="srow">${m.today.complete ? check : ring}<span class="sn">${m.isMe ? 'You' : esc(m.name)}</span><span class="sm">${m.today.done} of ${m.today.total}</span></div>`).join('')
      + Object.values(keys).map((k) => `<div class="srow"><span class="tag">Shared</span><span class="sn">${esc(k.name)}<span class="sm" style="display:block">${k.who.map((w) => `${esc(w.name)} ${w.done ? '✓' : '—'}`).join(' · ')}</span></span></div>`).join('');
  } else {
    const m = g.members.find((x) => x.id === ui.sel);
    if (!m) return '';
    title = m.isMe ? 'You' : m.name;
    const hl = m.today.complete ? '' : m.health === 'wilting' ? ' · wilting' : m.health === 'dropping' ? ' · dropping leaves' : m.health === 'thirsty' ? ' · getting thirsty' : '';
    stage = `${m.tree.name}${hl}${!hl ? ` · ${Math.round(m.tree.toNext * 10) / 10} growth to ${m.tree.nextName}` : ''}`;
    stats = [['Streak', m.streak ? `${m.streak} day${m.streak === 1 ? '' : 's'}` : 'Paused'], ['Today', `${m.today.done} of ${m.today.total}`], ['Growth', `${Math.round(m.tree.gp * 10) / 10}`]];
    const hs = [...(m.isMe ? S.habits : m.habits)].sort((a, b) => b.requiredToday - a.requiredToday);
    rows = hs.length ? hs.map((h) => {
      const note = h.doneToday ? (h.doneAt ? fmtTime(h.doneAt) : 'done') : perWeek(h.freq) ? `${Math.min(perWeek(h.freq), h.weekCount || 0)} of ${perWeek(h.freq)} this week` : !h.requiredToday ? 'not today' : h.dueTime ? `due ${fmtTime(h.dueTime)}` : '';
      return `<div class="srow">${h.doneToday ? check : ring}<span class="sn">${esc(h.name)}</span><span class="sm">${note}</span></div>`;
    }).join('') + (m.isMe ? '' : '<div class="sm" style="margin-top:8px">Personal habits are private; shared habits show here.</div>') : '<div class="sm">' + (m.isMe ? 'No habits yet.' : 'No shared habits. Personal habits are private.') + '</div>';
    if (m.isMe) actions = '<a class="btn" style="background:var(--card);color:var(--green-dk)" href="#tree">Open my tree</a>';
    else {
      const canNudge = m.today.total > 0 && !m.today.complete;
      if (canNudge) actions += m.nudgesLeft > 0
        ? `<button class="btn amber" data-nudge="${m.id}">${ICON.bell}<span>Nudge ${esc(m.name)} · ${m.nudgesLeft} left</span></button>`
        : '<div class="hint" style="text-align:center">Nudges used for today.</div>';
      actions += m.cheersLeft > 0
        ? `<button class="btn ${canNudge ? 'ghost' : ''}" data-cheer="${m.id}" style="margin-top:8px">Send a cheer</button>`
        : '<div class="hint" style="text-align:center;margin-top:8px">Cheers used for today.</div>';
    }
  }
  return `<div class="sheet-back" data-act="close-sheet"></div>
  <div class="sheet" role="dialog" aria-label="${esc(title)}">
    <div class="grab"></div>
    <div style="display:flex;align-items:flex-start;gap:12px"><div style="flex:1"><div class="ofs" style="font-size:22px;font-weight:700">${esc(title)}</div><div class="sm" style="margin-top:2px">${esc(stage)}</div></div>
      <button class="xbtn" data-act="close-sheet" aria-label="Close"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></button></div>
    <div class="stats">${stats.map(([k, v]) => `<div><div class="k">${k}</div><div class="v">${esc(v)}</div></div>`).join('')}</div>
    <div class="srows">${rows}</div>
    ${actions ? `<div style="margin-top:14px">${actions}</div>` : ''}
  </div>`;
}

function renderGarden() {
  const g = S.garden;
  if (ui.gardenForm || (!g && ui.forceGardenForm)) {
    const back = `<button class="link" data-act="close-garden-form">← Back to ${esc(g ? g.name : 'your garden')}</button>`;
    const full = (S.gardens || []).length >= (S.maxGardens || 5);
    return `<div class="page">${back}<div class="sm">Grow together</div><h1>${g ? 'Add a garden' : 'Your garden'}</h1>
      <div class="banner">${g ? `You can be in up to ${S.maxGardens || 5} gardens — for example one with a friend and one with family. Each garden has its own shared tree and its own shared habits; your personal tree is the same everywhere.` : 'A garden is where you and your friends keep each other accountable. Start one and share the code, or join with a friend’s code.'}</div>
      ${full ? `<div class="banner">You’re in ${S.maxGardens || 5} gardens already. Leave one (You tab) to add another.</div>` : ''}
      <div class="section"><h2>Start a garden</h2>
        <div class="field" style="margin-top:10px"><label class="f" for="gname">Garden name</label><input class="input" id="gname" placeholder="e.g. Our garden" maxlength="40"></div>
        <button class="btn" data-act="create-garden">Start a garden</button></div>
      <div class="section"><h2>Join a garden</h2>
        <div class="field" style="margin-top:10px"><label class="f" for="gcode">Invite code</label><input class="input" id="gcode" placeholder="6 letters, e.g. ZAG3UZ" autocapitalize="characters" maxlength="8" value="${esc(LS.get('joinCode', ''))}"></div>
        <button class="btn ghost" data-act="join-garden">Join</button></div>
    </div>`;
  }
  if (!g) {
    // Not in a garden yet: show your own tree in the forest instead of an empty page.
    const me = { id: S.me.id, name: S.me.name, isMe: true, tree: S.tree, health: S.health, streak: S.streak, today: S.todayStatus,
      habits: S.habits.map((h) => ({ ...h })), nudgesLeft: 0, cheersLeft: 0 };
    const solo = { solo: true, id: null, name: 'Your garden', members: [me], shared: { tree: S.tree, health: S.health, streak: 0 } };
    if (ui.sel && ui.sel !== me.id) ui.sel = null;
    return (S.invites && S.invites.length ? `<div class="page" style="padding-bottom:0">${invitesBanner()}</div>` : '') + forestScene(solo, isNight()) + sheetFor(solo);
  }
  if (ui.sel && ui.sel !== 'shared' && !g.members.some((m) => m.id === ui.sel)) ui.sel = null;
  return (S.invites && S.invites.length ? `<div class="page" style="padding-bottom:0">${invitesBanner()}</div>` : '') + forestScene(g, isNight()) + sheetFor(g);
}

function renderAdd() {
  if (ui.addTab === 'custom') return renderHabitForm();
  const have = new Set(S.habits.map((h) => h.name.toLowerCase()));
  const groups = Object.entries(PRESETS).map(([grp, items]) => `<div class="sl">${grp.toUpperCase()}</div><div class="list">${items.map((p) => {
    const on = have.has(p.name.toLowerCase());
    return `<button class="preset" data-preset="${p.key}" ${on ? 'disabled' : ''} aria-label="${on ? 'Already added: ' : 'Add '}${esc(p.name)}">
      <span class="t"><span class="n" style="display:block">${esc(p.name)}</span><span class="s">${esc(p.sub)}</span></span>
      <span class="plus ${on ? 'on' : ''}">${on ? ICON.check : ICON.plus}</span></button>`;
  }).join('')}</div>`).join('');
  return `<div class="page"><div class="sm">Pick one, or make your own</div><h1>Add a habit</h1>
    <div class="seg"><button class="on" data-tab="suggested">Suggested</button><button data-tab="custom">Custom</button></div>
    ${groups}</div>`;
}

function renderHabitForm() {
  const d = ui.draft || (ui.draft = { name: '', freq: 'daily', due: '21:00', remind: true, shared: false, presetKey: null });
  const pill = (f, l) => `<button class="pill ${(f === 'weekly' ? perWeek(d.freq) : d.freq === f) ? 'on' : ''}" data-freq="${f}">${l}</button>`;
  const pw = perWeek(d.freq);
  return `<div class="page"><div class="sm">Pick one, or make your own</div><h1>Add a habit</h1>
    <div class="seg"><button data-tab="suggested">Suggested</button><button class="on" data-tab="custom">Custom</button></div>
    <div style="margin-top:18px">
      <div class="field"><label class="f" for="hname">Habit name</label><input class="input" id="hname" maxlength="60" placeholder="e.g. Memorize one verse" value="${esc(d.name)}"></div>
      <div class="field"><div class="f">How often</div><div class="pills">${pill('daily', 'Every day')}${pill('weekdays', 'Weekdays')}${pill('weekly', 'Times a week')}</div></div>${pw ? `<div class="field"><div class="f">How many times a week</div><div class="stepper"><button class="pill" data-pw="-1" aria-label="Fewer times a week" ${pw <= 1 ? 'disabled' : ''}>−</button><div class="pwv"><b>${pw}</b> time${pw === 1 ? '' : 's'} a week</div><button class="pill" data-pw="1" aria-label="More times a week" ${pw >= 6 ? 'disabled' : ''}>+</button></div><div class="hint">Any days you like. These don’t count against your streak.</div></div>` : ''}
      <div class="switch-row"><div class="t"><div style="font-size:14px;font-weight:600">Remind me</div><div class="hint" style="margin:2px 0 0">If it’s not done by this time, your tree gets thirsty and you get a reminder.</div></div><input type="checkbox" class="switch" id="hremind" ${d.remind ? 'checked' : ''} aria-label="Remind me"></div>
      <div class="field" ${d.remind ? '' : 'hidden'}><label class="f" for="hdue">Check in by</label><input class="input" type="time" id="hdue" value="${esc(d.due)}"></div>
      ${(S.gardens || []).length ? `<div class="switch-row"><div class="t"><div style="font-size:14px;font-weight:600">Share with a garden</div><div class="hint" style="margin:2px 0 0">Everyone in the garden gets an invitation and can choose to join. You’ll see each other check in.</div></div><input type="checkbox" class="switch" id="hshared" ${d.shared ? 'checked' : ''} aria-label="Share with a garden"></div>
      ${d.shared && S.gardens.length > 1 ? `<div class="field"><label class="f" for="hgarden">Which garden</label><select class="input" id="hgarden">${S.gardens.map((x) => `<option value="${x.id}" ${x.id === (d.gardenId || ui.gid) ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select></div>` : ''}` : ''}
      <button class="btn" data-act="save-habit">Add habit</button>
    </div></div>`;
}

function renderMe() {
  const pushOK = 'PushManager' in window && 'serviceWorker' in navigator;
  const perm = 'Notification' in window ? Notification.permission : 'unsupported';
  let notif;
  if (isIOS && !standalone) notif = '<div class="banner">To get notifications on iPhone, add Grove to your Home Screen first (Share → Add to Home Screen), then open it from there.</div>';
  else if (!pushOK) notif = '<div class="hint">This browser doesn’t support notifications.</div>';
  else if (perm === 'denied') notif = '<div class="hint">Notifications are blocked. Turn them on in your phone’s Settings → Notifications → Grove.</div>';
  else if (S.me.pushDevices > 0 && perm === 'granted') notif = `<div class="hint" style="margin-bottom:10px">Notifications are on for ${S.me.pushDevices} device${S.me.pushDevices === 1 ? '' : 's'}.</div><button class="btn ghost small" data-act="test-push">Send a test notification</button>`;
  else notif = '<button class="btn" data-act="enable-push">Turn on notifications</button><div class="hint">For reminders, nudges, and when friends finish their day.</div>';
  const gname = (id) => ((S.gardens || []).find((x) => x.id === id) || {}).name;
  const habits = S.habits.map((h) => {
    const sharing = ui.shareHabit === h.id;
    const shareBtn = h.sharedKey
      ? `<button class="btn ghost small" data-unshare="${h.id}" aria-label="Stop sharing ${esc(h.name)}">Stop sharing</button>`
      : (S.gardens || []).length ? `<button class="btn ghost small" data-share="${h.id}" aria-label="Share ${esc(h.name)} with a garden">Share</button>` : '';
    return `<div class="card" style="padding:12px 14px">
      <div class="row-between" style="align-items:center"><div style="min-width:0"><div style="font-size:15px;font-weight:600">${esc(h.name)}</div>
        <div class="sm">${freqLabel(h.freq)}${h.dueTime ? ' · by ' + fmtTime(h.dueTime) : ''}${h.sharedKey ? ` · shared${gname(h.gardenId) ? ' with ' + esc(gname(h.gardenId)) : ''}` : ''}</div></div></div>
      ${sharing ? `<div style="margin-top:10px">${S.gardens.length > 1 ? `<label class="f" for="sharegarden">Share with</label><select class="input" id="sharegarden">${S.gardens.map((x) => `<option value="${x.id}" ${x.id === ui.gid ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select>` : `<div class="hint" style="margin:0 0 4px">Share with ${esc(S.gardens[0].name)}?</div>`}
        <div class="hint">Everyone there gets an invitation to join. Your history with this habit is kept.</div>
        <div style="display:flex;gap:8px;margin-top:8px"><button class="btn small" data-share-confirm="${h.id}">Share habit</button><button class="btn ghost small" data-share-cancel="1">Cancel</button></div></div>`
      : `<div style="display:flex;gap:8px;margin-top:10px">${shareBtn}<button class="btn danger small" data-del="${h.id}" aria-label="Remove ${esc(h.name)}">Remove</button></div>`}
    </div>`;
  }).join('');
  return `<div class="page"><div class="sm">Settings</div><h1>You</h1>
    <div class="section"><label class="f" for="myname">Your name</label>
      <div style="display:flex;gap:8px"><input class="input" id="myname" maxlength="40" value="${esc(S.me.name)}"><button class="btn small ghost" data-act="save-name">Save</button></div></div>
    <div class="section"><h2 style="margin-bottom:10px">Notifications</h2>${notif}</div>
    <div class="section"><div class="switch-row"><div class="t"><div style="font-size:14px;font-weight:600">Sounds</div><div class="hint" style="margin:2px 0 0">Plays on check-ins. Stays quiet when your phone is on silent.</div></div><input type="checkbox" class="switch" id="soundsw" ${LS.get('sound', true) ? 'checked' : ''} aria-label="Sounds"></div></div>
    <div class="section"><h2 style="margin-bottom:10px">Your habits</h2>${habits ? `<div class="list">${habits}</div>` : '<div class="empty">No habits yet.</div>'}</div>
    <div class="section"><h2>Sign-in key</h2><div class="hint">Use this to sign in on another phone, or if you reinstall. Keep it private — anyone with it can use your account.</div>
      <div class="keybox" id="keybox">${LS.get('showKey', false) ? esc(token) : '••••••••••••••••••••••••••••••••'}</div>
      <div style="display:flex;gap:8px"><button class="btn small ghost" data-act="toggle-key">${LS.get('showKey', false) ? 'Hide' : 'Show'}</button><button class="btn small ghost" data-act="copy-key">Copy</button></div></div>
    <div class="section"><h2 style="margin-bottom:10px">Sign in on another device</h2>
      <div class="hint" style="margin-bottom:10px">Works on a computer or a new phone. Get a one-time code here, then on the other device choose "I have a one-time code" and enter your name and the code. It expires in 10 minutes.</div>
      ${ui.transferCode ? `<div class="code" style="text-align:center">${esc(ui.transferCode)}</div>` : '<button class="btn ghost" data-act="transfer-code">Get a one-time code</button>'}</div>
    <div class="section"><h2 style="margin-bottom:10px">Garden admin</h2>
      <div class="hint" style="margin-bottom:10px">If someone in your garden lost their sign-in key, issue them a one-time recovery code. You never see their key; their habits and history stay intact. The admin key is not stored on this device.</div>
      <div class="field"><label class="f" for="adminname">Their name</label><input class="input" id="adminname" maxlength="40" placeholder="Name on their account"></div>
      <div class="field"><label class="f" for="adminkey">Admin key</label><input class="input" id="adminkey" type="password" autocomplete="off" placeholder="Admin key"></div>
      <button class="btn ghost" data-act="admin-code">Issue recovery code</button>
      ${ui.adminCode ? `<div class="code" style="text-align:center">${esc(ui.adminCode)}</div><div class="hint" style="text-align:center">Give this to them privately. It works once and expires in 24 hours.</div>` : ''}
      <div class="hint" style="margin:16px 0 10px">To permanently delete an account, like a test account, type their name again below and use the same admin key. Their habits and history are removed too. This cannot be undone.</div>
      <div class="field"><label class="f" for="adminconfirm">Type their name again to confirm</label><input class="input" id="adminconfirm" maxlength="40" autocomplete="off" placeholder="Name on their account"></div>
      <button class="btn danger" data-act="admin-delete">Delete account permanently</button></div>
    ${(S.gardens || []).length ? `<div class="section"><h2 style="margin-bottom:10px">Your gardens</h2><div class="list">${S.gardens.map((x) => `<div class="card"><div class="row-between"><div style="min-width:0"><div style="font-size:15px;font-weight:600">${esc(x.name)}</div><div class="sm">${x.members} ${x.members === 1 ? 'person' : 'people'} · ${x.role === 'owner' ? 'You started it' : 'Member'} · code ${esc(x.inviteCode)}</div></div></div>
      <div style="display:flex;gap:8px;margin-top:10px"><button class="btn small ghost" data-leave="${x.id}">Leave</button>${x.role === 'owner' ? `<button class="btn small danger" data-delgarden="${x.id}">Delete garden</button>` : ''}</div></div>`).join('')}</div>
      <div class="hint">Leaving or deleting a garden never deletes anyone’s habits or trees. Shared habits from that garden become personal habits.</div></div>` : ''}
    <div class="section"><button class="btn ghost" data-act="sign-out">Sign out of this device</button></div>
  </div>`;
}

function renderOnboarding() {
  const iosTip = isIOS && !standalone
    ? '<div class="banner"><b>Tip:</b> Add Grove to your Home Screen first — tap Share, then “Add to Home Screen” — and open it from there before signing up. iPhone keeps home-screen apps separate from Safari, and notifications only work from the Home Screen.</div>'
    : '';
  const hero = `<div style="display:flex;flex-direction:column;align-items:center;text-align:center;margin-top:20px">
      <div style="width:200px;height:150px">${treeSVG('sapling', 'healthy')}</div>
      <div class="ofs" style="font-size:52px;font-weight:700;letter-spacing:-1px;margin-top:6px">Grove</div>
      <div style="color:var(--muted2);font-size:17px">Keep each other growing</div></div>`;
  if (ui.onboardStep === 'code') {
    return `<div class="page">${hero}<div class="section">
      <div class="field"><label class="f" for="codename">Your name</label><input class="input" id="codename" placeholder="Name on your account" autocomplete="name"></div>
      <div class="field"><label class="f" for="codein">One-time code</label><input class="input" id="codein" placeholder="XXXX-XXXX" autocomplete="off" autocapitalize="characters"></div>
      <button class="btn" data-act="use-code">Sign in</button>
      <button class="link" data-act="back-name">← Back</button></div></div>`;
  }
  if (ui.onboardStep === 'key') {
    return `<div class="page">${hero}<div class="section">
      <div class="field"><label class="f" for="keyin">Sign-in key</label><input class="input" id="keyin" placeholder="Paste your key" autocomplete="off" autocapitalize="off"></div>
      <button class="btn" data-act="use-key">Sign in</button>
      <button class="link" data-act="back-name">← Back</button></div></div>`;
  }
  return `<div class="page">${hero}${iosTip}<div class="section">
      <div class="field"><label class="f" for="nm">What’s your name?</label><input class="input" id="nm" maxlength="40" placeholder="First name" autocomplete="given-name"></div>
      <button class="btn" data-act="signup">Get started</button>
      <button class="link" data-act="have-key">I already have a sign-in key</button>
      <button class="link" data-act="have-code">I have a one-time code</button></div></div>`;
}

function renderSaveKey() {
  return `<div class="page"><h1>Welcome to Grove</h1>
    <div class="banner">This is your sign-in key. Save it somewhere safe, like a password manager. If you lose it, your garden admin can issue you a recovery code, so you will not lose your habits.</div>
    <div class="section"><div class="keybox">${esc(token)}</div>
    <button class="btn ghost" data-act="copy-key">Copy sign-in key</button>
    <button class="btn" style="margin-top:10px" data-act="saved-key">I saved it — pick my habits</button></div></div>`;
}

// ---------- events ----------
function bind() {
  app.querySelectorAll('[data-check]').forEach((b) => (b.onclick = () => toggleHabit(b.dataset.check)));
  app.querySelectorAll('[data-nudge]').forEach((b) => (b.onclick = () => nudge(b.dataset.nudge, b, 'nudge')));
  app.querySelectorAll('[data-cheer]').forEach((b) => (b.onclick = () => nudge(b.dataset.cheer, b, 'cheer')));
  app.querySelectorAll('[data-accept]').forEach((b) => (b.onclick = () => busy(b, async () => { S = await api('/habits/' + b.dataset.accept + '/accept', 'POST', {}); render(); toast('Joined. It counts starting today.'); })));
  app.querySelectorAll('[data-decline]').forEach((b) => (b.onclick = () => busy(b, async () => { S = await api('/habits/' + b.dataset.decline + '/decline', 'POST', {}); render(); toast('No problem — invitation declined.'); })));
  app.querySelectorAll('[data-sel]').forEach((b) => (b.onclick = () => { ui.sel = ui.sel === b.dataset.sel ? null : b.dataset.sel; sound('tick'); render(); }));
  app.querySelectorAll('[data-tab]').forEach((b) => (b.onclick = () => { ui.addTab = b.dataset.tab; if (b.dataset.tab === 'custom' && !ui.draft) ui.draft = null; render(); }));
  app.querySelectorAll('[data-preset]').forEach((b) => (b.onclick = () => {
    const p = Object.values(PRESETS).flat().find((x) => x.key === b.dataset.preset);
    ui.draft = { name: p.name, freq: p.freq, due: p.due, remind: true, shared: false, presetKey: p.key };
    ui.addTab = 'custom'; sound('tick'); render();
  }));
  app.querySelectorAll('[data-freq]').forEach((b) => (b.onclick = () => { syncDraft(); ui.draft.freq = b.dataset.freq === 'weekly' ? `weekly${perWeek(ui.draft.freq) || 3}` : b.dataset.freq; render(); }));
  app.querySelectorAll('[data-pw]').forEach((b) => (b.onclick = () => { syncDraft(); const n = Math.max(1, Math.min(6, (perWeek(ui.draft.freq) || 3) + Number(b.dataset.pw))); ui.draft.freq = `weekly${n}`; render(); }));
  app.querySelectorAll('[data-del]').forEach((b) => (b.onclick = () => removeHabit(b.dataset.del)));
  app.querySelectorAll('[data-share]').forEach((b) => (b.onclick = () => { ui.shareHabit = b.dataset.share; render(); }));
  app.querySelectorAll('[data-share-cancel]').forEach((b) => (b.onclick = () => { ui.shareHabit = null; render(); }));
  app.querySelectorAll('[data-share-confirm]').forEach((b) => (b.onclick = () => busy(b, async () => {
    const sel = $('#sharegarden');
    const gid = sel ? sel.value : S.gardens[0].id;
    S = await api(`/habits/${b.dataset.shareConfirm}/share`, 'POST', { gardenId: gid });
    ui.shareHabit = null; render(); sound('plink');
    toast(`Shared with ${(S.gardens.find((x) => x.id === gid) || {}).name || 'your garden'}. Everyone there got an invitation.`);
  })));
  app.querySelectorAll('[data-unshare]').forEach((b) => (b.onclick = () => {
    const h = S.habits.find((x) => x.id === b.dataset.unshare);
    if (!h || !confirm(`Stop sharing “${h.name}”? It becomes a personal habit again; your history is kept. Friends who joined keep their own copy.`)) return;
    busy(b, async () => { S = await api(`/habits/${h.id}/unshare`, 'POST', {}); render(); toast('It’s a personal habit again.'); });
  }));
  const rem = $('#hremind'); if (rem) rem.onchange = () => { syncDraft(); render(); };
  const hsh = $('#hshared'); if (hsh) hsh.onchange = () => { syncDraft(); render(); };
  const ss = $('#soundsw'); if (ss) ss.onchange = () => { LS.set('sound', ss.checked); if (ss.checked) sound('plink'); };
  app.querySelectorAll('[data-act]').forEach((b) => (b.onclick = () => ACTIONS[b.dataset.act] && ACTIONS[b.dataset.act](b)));
  app.querySelectorAll('[data-garden]').forEach((b) => (b.onclick = () => { if (b.dataset.garden === ui.gid) return; ui.gid = b.dataset.garden; ui.sel = null; LS.set('garden', ui.gid); sound('tick'); refresh(); }));
  app.querySelectorAll('[data-leave]').forEach((b) => (b.onclick = () => {
    const x = S.gardens.find((y) => y.id === b.dataset.leave);
    if (!x || !confirm(`Leave ${x.name}? Your habits and tree stay with you. Shared habits from this garden become personal habits.`)) return;
    busy(b, async () => { S = await api('/garden/leave', 'POST', { gardenId: x.id }); render(); toast(`You left ${x.name}.`); });
  }));
  app.querySelectorAll('[data-delgarden]').forEach((b) => (b.onclick = () => {
    const x = S.gardens.find((y) => y.id === b.dataset.delgarden);
    if (!x) return;
    const typed = prompt(`Delete “${x.name}” for everyone? Everyone keeps their own habits and trees; the shared tree and invite code are removed. Type the garden name to confirm:`);
    if (typed === null) return;
    busy(b, async () => { S = await api('/garden/delete', 'POST', { gardenId: x.id, confirmName: typed }); render(); toast(`${x.name} was deleted.`); });
  }));
  const nm = $('#nm'); if (nm) nm.onkeydown = (e) => { if (e.key === 'Enter') ACTIONS.signup(); };
}

function syncDraft() {
  if (!ui.draft) return;
  const n = $('#hname'), d = $('#hdue'), r = $('#hremind'), s = $('#hshared');
  if (n) ui.draft.name = n.value;
  if (d) ui.draft.due = d.value || ui.draft.due;
  if (r) ui.draft.remind = r.checked;
  if (s) ui.draft.shared = s.checked;
  const gs = $('#hgarden'); if (gs) ui.draft.gardenId = gs.value;
}

async function busy(btn, fn) {
  if (ui.busy) return;
  ui.busy = true; if (btn) btn.disabled = true;
  try { await fn(); } catch (e) { toast(e.message); } finally { ui.busy = false; if (btn && btn.isConnected) btn.disabled = false; }
}

const ACTIONS = {
  signup: (b) => busy(b, async () => {
    const name = ($('#nm').value || '').trim();
    if (!name) { toast('Please enter your name.'); return; }
    const r = await api('/signup', 'POST', { name, tz });
    token = r.token; LS.set('token', token);
    await refresh();
    ui.justSignedUp = true;
    render();
  }),
  'have-key': () => { ui.onboardStep = 'key'; render(); },
  'have-code': () => { ui.onboardStep = 'code'; render(); },
  'saved-key': () => { ui.justSignedUp = false; view = 'add'; location.hash = '#add'; render(); },
  'use-code': (b) => busy(b, async () => {
    const name = ($('#codename').value || '').trim();
    const code = ($('#codein').value || '').trim();
    if (!name || !code) { toast('Enter your name and the code.'); return; }
    const r = await api('/signin-code', 'POST', { name, code });
    token = r.token; LS.set('token', token);
    await refresh(true);
    view = 'tree'; location.hash = '#tree'; render();
    toast('Signed in. Welcome back.');
  }),
  'transfer-code': (b) => busy(b, async () => {
    const r = await api('/transfer-code', 'POST', {});
    ui.transferCode = r.code; render();
    toast('Code ready — it expires in 10 minutes.');
  }),
  'admin-code': (b) => busy(b, async () => {
    const name = ($('#adminname').value || '').trim();
    const key = ($('#adminkey').value || '').trim();
    if (!name || !key) { toast('Enter their name and the admin key.'); return; }
    const res = await fetch(API + '/api/admin/recovery-code', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Admin-Key': key },
      body: JSON.stringify({ name }),
    });
    const j = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(j.error || 'That did not work.');
    if (j.ambiguous) throw new Error('More than one account has that name. Ask Muse to sort out which one.');
    ui.adminCode = j.code; render();
  }),
  'admin-delete': (b) => busy(b, async () => {
    const name = ($('#adminname').value || '').trim();
    const confirmName = ($('#adminconfirm').value || '').trim();
    const key = ($('#adminkey').value || '').trim();
    if (!name || !key) { toast('Enter their name and the admin key.'); return; }
    if (confirmName.toLowerCase() !== name.toLowerCase()) { toast('Type their name again to confirm deletion.'); return; }
    if (!confirm(`Permanently delete ${name} and all their Grove data? This cannot be undone.`)) return;
    const res = await fetch(API + '/api/admin/delete-account', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Admin-Key': key },
      body: JSON.stringify({ name, confirmName }),
    });
    const j = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(j.error || 'That did not work.');
    if (j.ambiguous) throw new Error('More than one account has that name. Ask Muse to sort out which one.');
    ui.adminCode = null;
    if (j.id === S.me.id) { signOut(false); toast('Your account was deleted.'); return; }
    await refresh(true);
    render();
    toast(`${j.name} was deleted.`);
  }),
  'back-name': () => { ui.onboardStep = 'name'; render(); },
  'use-key': (b) => busy(b, async () => {
    const k = ($('#keyin').value || '').trim();
    if (!k) return;
    token = k;
    try { await refresh(true); LS.set('token', token); toast('Signed in.'); }
    catch (e) { token = null; throw new Error('That key didn’t work. Check it and try again.'); }
  }),
  'create-garden': (b) => busy(b, async () => {
    S = await api('/garden/create', 'POST', { name: $('#gname').value });
    ui.gardenForm = false; location.hash = '#garden'; render(); toast('Garden started. Share the code with your friend.');
  }),
  'join-garden': (b) => busy(b, async () => {
    S = await api('/garden/join', 'POST', { code: $('#gcode').value });
    ui.gardenForm = false; LS.del('joinCode'); location.hash = '#garden'; render(); toast(`You joined ${S.garden.name}.`);
  }),
  'share-invite': async () => {
    const g = S.garden;
    const url = location.origin + location.pathname + '?join=' + g.inviteCode;
    const text = `Join my Grove garden “${g.name}” so we can keep each other accountable. Open ${url}, add it to your Home Screen, then go to Garden → Join (the code ${g.inviteCode} should already be filled in)`;
    try {
      if (navigator.share) await navigator.share({ title: 'Join my Grove garden', text });
      else { await navigator.clipboard.writeText(text); toast('Invite copied.'); }
    } catch {}
  },
  'save-habit': (b) => busy(b, async () => {
    syncDraft();
    const d = ui.draft;
    if (!d.name.trim()) { toast('Give the habit a name.'); return; }
    S = await api('/habits', 'POST', { name: d.name, freq: d.freq, dueTime: d.remind ? d.due : null, shared: d.shared, gardenId: d.shared ? (d.gardenId || ui.gid) : null, presetKey: d.presetKey });
    ui.draft = null; ui.addTab = 'suggested';
    sound('plink'); toast('Habit added.');
    location.hash = '#tree';
  }),
  'save-name': (b) => busy(b, async () => { S = await api('/me', 'POST', { name: $('#myname').value, tz }); render(); toast('Saved.'); }),
  'enable-push': (b) => busy(b, enablePush),
  'test-push': (b) => busy(b, async () => {
    const r = await api('/push/test', 'POST', {});
    toast(r.delivered ? 'Sent — it should arrive in a few seconds.' : 'Couldn’t deliver. Try turning notifications on again.');
  }),
  'close-sheet': () => { ui.sel = null; render(); },
  'toggle-key': () => { LS.set('showKey', !LS.get('showKey', false)); render(); },
  'copy-key': async () => { try { await navigator.clipboard.writeText(token); toast('Sign-in key copied.'); } catch { toast('Couldn’t copy — tap Show and copy it by hand.'); } },
  'new-garden': () => { ui.gardenForm = true; ui.sel = null; render(); window.scrollTo(0, 0); },
  'close-garden-form': () => { ui.gardenForm = false; ui.forceGardenForm = false; render(); },
  'sign-out': () => {
    if (!confirm('Sign out of this device? You’ll need your sign-in key to get back in — copy it first.')) return;
    signOut(false);
  },
};

function signOut(expired) {
  LS.del('cachedState');
  token = null; S = null; LS.del('token'); ui.onboardStep = 'name';
  render();
  if (expired) toast('You were signed out. Use your sign-in key to get back in.');
}

async function toggleHabit(id) {
  const h = S.habits.find((x) => x.id === id);
  if (!h || toggleHabit.pending) return;
  toggleHabit.pending = true;
  const done = !h.doneToday;
  h.doneToday = done;
  if (h.weekCount != null) h.weekCount += done ? 1 : -1;
  if (h.requiredToday) S.todayStatus.done += done ? 1 : -1;
  render();
  if (done) { haptic(12); sound('plink'); waterTree(); }
  try {
    const r = await api('/checkin', 'POST', { habitId: id, done });
    const prev = S;
    S = r.state;
    const ev = r.events;
    setTimeout(() => {
      render();
      if (ev.levelUp) {
        celebrate({ kicker: 'NEW STAGE', title: `Your ${prev.tree.name.toLowerCase()} grew into a ${ev.levelUp.name}`, text: `${S.streak} day${S.streak === 1 ? '' : 's'} of showing up. ${S.garden ? 'Your garden will see it.' : 'Keep it going.'}`, stage: ev.levelUp.key });
      } else if (ev.sharedLevelUp) {
        celebrate({ kicker: 'SHARED TREE', title: `Your shared tree grew into a ${ev.sharedLevelUp.name}`, text: 'Everyone showed up. That’s what it’s for.', stage: ev.sharedLevelUp.key });
      } else if (ev.revived) {
        sound('revive'); haptic([20, 40, 20]); toast('Your tree is back! Streak saved.');
      } else if (ev.dayComplete) {
        toast(S.garden ? 'All done today — your garden got watered.' : 'All done today!');
      }
    }, done ? 1900 : 0);
  } catch (e) {
    h.doneToday = !done; render(); toast(e.message);
  } finally {
    toggleHabit.pending = false;
  }
}

async function nudge(userId, btn, kind) {
  const m = S.garden.members.find((x) => x.id === userId);
  await busy(btn, async () => {
    const bell = btn.querySelector('svg'); if (bell) bell.classList.add('bell-shake');
    const r = await api('/nudge', 'POST', { toUserId: userId, kind });
    sound('nudge'); haptic(20);
    S = r.state;
    setTimeout(render, 700);
    const label = kind === 'cheer' ? 'Cheer' : 'Nudge';
    toast(r.delivered ? `${label} sent to ${m.name}.` : `${label} saved, but ${m.name} hasn’t turned on notifications yet.`);
  });
}

async function removeHabit(id) {
  const h = S.habits.find((x) => x.id === id);
  if (!h || !confirm(`Remove “${h.name}”? Past check-ins stay counted.`)) return;
  try { S = await api('/habits/' + id, 'DELETE'); render(); toast('Removed.'); } catch (e) { toast(e.message); }
}

// ---------- notifications ----------
function b64uToU8(s) {
  s = s.replace(/-/g, '+').replace(/_/g, '/'); while (s.length % 4) s += '=';
  const b = atob(s); const u = new Uint8Array(b.length);
  for (let i = 0; i < b.length; i++) u[i] = b.charCodeAt(i);
  return u;
}
async function subscribePush() {
  const reg = await navigator.serviceWorker.ready;
  const { vapidPublicKey } = await api('/config');
  if (!vapidPublicKey) throw new Error('Notifications aren’t set up on the server yet.');
  let sub = await reg.pushManager.getSubscription();
  if (sub) {
    // If the server's key changed, the old subscription won't work — replace it.
    const k = sub.options && sub.options.applicationServerKey;
    if (k && btoa(String.fromCharCode(...new Uint8Array(k))) !== btoa(String.fromCharCode(...b64uToU8(vapidPublicKey)))) { await sub.unsubscribe(); sub = null; }
  }
  if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64uToU8(vapidPublicKey) });
  await api('/push/subscribe', 'POST', { subscription: sub.toJSON() });
}
async function enablePush() {
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) {
    toast(isIOS && !standalone ? 'Add Grove to your Home Screen first, then open it from there.' : 'This browser doesn’t support notifications.', 4000);
    return;
  }
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') { toast('Notifications are off. You can turn them on in Settings → Notifications → Grove.', 4000); render(); return; }
  await subscribePush();
  await refresh();
  toast('Notifications are on.');
}

// ---------- boot ----------
async function refresh(throwOnFail) {
  try {
    S = await api('/state');
    LS.set('cachedState', S);
    if (S.me.tz !== tz) api('/me', 'POST', { tz }).catch(() => {});
    render();
  } catch (e) {
    if (throwOnFail) throw e;
    if (e.status === 401) { signOut(true); return; }
    if (!S) app.innerHTML = `<div class="page"><h1>Grove</h1><div class="banner">${esc(e.message)}</div><button class="btn" style="margin-top:16px" onclick="location.reload()">Try again</button></div>`;
    else toast(e.message);
  }
}

window.addEventListener('hashchange', () => { view = (location.hash || '#tree').slice(1); ui.sel = null; if (view !== 'add') { ui.addTab = 'suggested'; ui.draft = null; } render(); window.scrollTo(0, 0); });
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && token) refresh(); });

const params = new URLSearchParams(location.search);
if (params.get('join')) LS.set('joinCode', params.get('join').toUpperCase());

if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});

if (token) {
  S = LS.get('cachedState', null); // last known garden, so the app still opens offline
  render();
  refresh().then(() => {
    // Keep this device's push subscription registered with the server.
    if ('Notification' in window && Notification.permission === 'granted' && 'PushManager' in window) subscribePush().catch(() => {});
  });
} else {
  render();
}
})();
