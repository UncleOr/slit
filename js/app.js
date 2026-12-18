import * as DB from './db.js?v=7';
import { ITEMS, ITEM_ORDER, RARITIES, BOXES, BOX_ORDER, LEVELS, LEVEL_ORDER, rollItem, CANCEL_MS, dayKey, ROLES } from './game.js?v=7';

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const root = $('#app');

const S = { me: null, users: [], tasks: [], comps: [], groups: [], settings: null, tab: null, subs: [], migrated: false, loaded: {} };

// ---------- who is who
const roleOf = (u) => (u && u.role === 'admin' ? 'head' : u && u.role);
const isKid = () => roleOf(S.me) === 'kid';
const isHead = () => roleOf(S.me) === 'head';
const isTeacher = () => roleOf(S.me) === 'teacher';
const isParent = () => roleOf(S.me) === 'parent';
const canAddPeople = () => isHead() || isTeacher();
const kids = () => S.users.filter((u) => u.role === 'kid');
const people = (role) => S.users.filter((u) => roleOf(u) === role);
const groupOf = (id) => S.groups.find((g) => g.id === id);
const userById = (id) => S.users.find((u) => u.id === id || (u.prevIds || []).includes(id));
const byName = (a, b) => a.name.localeCompare(b.name, 'he');
const owns = (u, item) => ((u && u.items) || {})[item] > 0;
const itemCount = (u) => Object.values(u.items || {}).reduce((a, b) => a + b, 0);

function myKids() {
  if (isHead()) return kids();
  if (isTeacher()) return S.me.groupId ? kids().filter((k) => k.groupId === S.me.groupId) : [];
  if (isParent()) return kids().filter((k) => (k.parentIds || []).includes(S.me.id));
  return [];
}
// parents a head or teacher can link to a kid
const parentChoices = () => (isHead() ? people('parent') : people('parent').filter((p) => p.groupId === S.me.groupId)).sort(byName);

// tasks a kid sees: for everyone, for the kid's group, and just for the kid
const tasksFor = (kid) => S.tasks.filter((t) => !t.scope || t.scope === 'all'
  || (t.scope === 'group' && t.groupId && t.groupId === kid.groupId)
  || (t.scope === 'kid' && userById(t.kidId)?.id === kid.id));
function canEditTask(t) {
  if (isHead() || t.createdBy === S.me.id) return true;
  if (isTeacher()) return (t.scope === 'group' && t.groupId === S.me.groupId)
    || (t.scope === 'kid' && myKids().some((k) => k.id === userById(t.kidId)?.id));
  return false;
}
function scopeLabel(t) {
  if (!t.scope || t.scope === 'all') return 'לכל הילדים';
  if (t.scope === 'group') return `לקבוצה ${groupOf(t.groupId)?.name || ''}`;
  return `רק ל${userById(t.kidId)?.name || 'ילד שהוסר'}`;
}

// ---------- small helpers
function toast(msg, kind = '') {
  const t = document.createElement('div');
  t.className = 'toast ' + kind;
  t.textContent = msg;
  $('#toasts').appendChild(t);
  setTimeout(() => t.classList.add('out'), 2600);
  setTimeout(() => t.remove(), 3100);
}
function ago(ms) {
  const m = Math.floor((Date.now() - ms) / 60000);
  if (m < 1) return 'עכשיו';
  if (m < 60) return m === 1 ? 'לפני דקה' : `לפני ${m} דקות`;
  const h = Math.floor(m / 60);
  if (h < 24) return h === 1 ? 'לפני שעה' : `לפני ${h} שעות`;
  const d = Math.floor(h / 24);
  return d === 1 ? 'אתמול' : `לפני ${d} ימים`;
}
// not paid yet: approve or reject any time. Paid: can be undone for 24 hours after the payment.
const waiting = (c) => c.status === 'pending' && !DB.isPaid(c);
const canUndo = (c) => ['pending', 'approved'].includes(c.status) && DB.isPaid(c) && Date.now() - c.okMs < CANCEL_MS;
const canCancel = (c) => waiting(c) || canUndo(c);
const isOff = (c) => ['cancelled', 'rejected'].includes(c.status);
const star = '<span class="st" aria-hidden="true">⭐</span>';
const coin = '<span class="st" aria-hidden="true">🪙</span>';

function busy(btn, on) {
  if (!btn) return;
  btn.disabled = on;
  btn.classList.toggle('busy', on);
}

// modal form: ask({title, text, fields, ok, cancel, danger}) -> values | null
// field: {name, label, type: text|password|number|select|checks, value, options: [[value, label]], required}
function ask({ title, text = '', fields = [], ok = 'אישור', cancel = 'ביטול', danger = false }) {
  return new Promise((resolve) => {
    const m = document.createElement('div');
    m.className = 'modal';
    const field = (f) => {
      if (f.type === 'select') return `<label class="field"><span>${esc(f.label)}</span><select name="${f.name}">${f.options.map(([v, l]) =>
        `<option value="${esc(v)}" ${v === f.value ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></label>`;
      if (f.type === 'checks') return `<fieldset class="field checks"><span>${esc(f.label)}</span>${f.options.length ? f.options.map(([v, l]) =>
        `<label class="check"><input type="checkbox" name="${f.name}" value="${esc(v)}" ${(f.value || []).includes(v) ? 'checked' : ''}>${esc(l)}</label>`).join('')
        : `<small>${esc(f.empty || 'אין מה לבחור')}</small>`}</fieldset>`;
      return `<label class="field"><span>${esc(f.label)}</span>
        <input name="${f.name}" type="${f.type || 'text'}" value="${esc(f.value ?? '')}" ${f.min != null ? `min="${f.min}"` : ''}
        ${f.type === 'password' ? 'autocomplete="new-password"' : 'autocomplete="off"'}></label>`;
    };
    m.innerHTML = `<form class="modal-card" novalidate>
      <h3>${esc(title)}</h3>${text ? `<p>${text}</p>` : ''}${fields.map(field).join('')}
      <div class="row-btns"><button type="submit" class="btn ${danger ? 'danger' : 'primary'}">${esc(ok)}</button>
      <button type="button" class="btn ghost" data-x>${esc(cancel)}</button></div></form>`;
    const done = (v) => { m.remove(); resolve(v); };
    m.addEventListener('click', (e) => { if (e.target === m || e.target.hasAttribute('data-x')) done(null); });
    $('form', m).addEventListener('submit', (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const vals = {};
      for (const f of fields) vals[f.name] = f.type === 'checks' ? fd.getAll(f.name) : String(fd.get(f.name) ?? '');
      const missing = fields.some((f) => !['checks', 'select'].includes(f.type) && f.required !== false && !vals[f.name].trim());
      if (missing) return;
      done(vals);
    });
    document.body.appendChild(m);
    const first = $('input:not([type=checkbox]), select', m);
    (first || $('button', m)).focus();
  });
}

// ---------- boot
function screen(html, cls = '') {
  root.className = cls;
  root.innerHTML = html;
}
const logo = (big) => `<div class="logo ${big ? 'big' : ''}"><img src="img/item-coin.webp" alt=""><span>SLIT</span></div>`;

function stopSubs() { S.subs.forEach((u) => u()); S.subs = []; }

if (!DB.CONFIGURED) {
  screen(`<div class="center-card">${logo(true)}<p>האפליקציה עוד לא מחוברת למסד הנתונים.</p></div>`, 'gate');
} else {
  DB.onAuth(async (user) => {
    stopSubs();
    S.me = null;
    S.tab = null;
    S.loaded = {};
    if (!user) {
      let s;
      try { s = await DB.getSettings(); } catch { s = undefined; }
      if (s === null) showSetup(); else showLogin();
      return;
    }
    screen(`<div class="center-card">${logo(true)}<div class="spinner"></div></div>`, 'gate');
    const missing = setTimeout(() => {
      if (!S.me) screen(`<div class="center-card">${logo(true)}<p>החשבון הזה כבר לא פעיל.</p>
        <button class="btn primary" id="out">חזרה לכניסה</button></div>`, 'gate'), $('#out').onclick = DB.logout;
    }, 6000);
    S.subs.push(DB.watchUser(user.uid, (me) => {
      if (!me) return;
      clearTimeout(missing);
      const first = !S.me;
      const roleChanged = S.me && roleOf(S.me) !== roleOf(me);
      S.me = me;
      if (first) startApp();
      else if (roleChanged) { stopSubs(); location.reload(); }
      else renderAll();
    }));
  });
}

function showLogin() {
  screen(`<form class="center-card" id="f" novalidate>${logo(true)}
    <p class="tag">עושים משימות, צוברים כוכבים, פותחים תיבות</p>
    <label class="field"><span>השם שלי</span><input name="name" autocomplete="username" required></label>
    <label class="field"><span>סיסמה</span><input name="pw" type="password" autocomplete="current-password" required></label>
    <button class="btn primary big" type="submit">כניסה</button>
    <p class="err" id="err"></p></form>`, 'gate');
  $('#f').addEventListener('submit', async (e) => {
    e.preventDefault();
    const { name, pw } = Object.fromEntries(new FormData(e.target));
    if (!name.trim() || !pw) return ($('#err').textContent = 'צריך למלא שם וסיסמה');
    const b = $('button', e.target);
    busy(b, true);
    try { await DB.login(name, pw); } catch (er) { $('#err').textContent = DB.friendlyError(er); busy(b, false); }
  });
}

function showSetup() {
  screen(`<form class="center-card" id="f" novalidate>${logo(true)}
    <h2>מקימים את SLIT</h2>
    <p>החשבון הראשון הוא של המנהל הראשי: הוא מוסיף קבוצות, מורים, הורים וילדים.</p>
    <label class="field"><span>השם שלך</span><input name="name" autocomplete="username" required></label>
    <label class="field"><span>סיסמה (לפחות 6 תווים)</span><input name="pw" type="password" autocomplete="new-password" required></label>
    <label class="field"><span>שוב את הסיסמה</span><input name="pw2" type="password" autocomplete="new-password" required></label>
    <button class="btn primary big" type="submit">יצירת חשבון</button>
    <p class="err" id="err"></p></form>`, 'gate');
  $('#f').addEventListener('submit', async (e) => {
    e.preventDefault();
    const { name, pw, pw2 } = Object.fromEntries(new FormData(e.target));
    const err = $('#err');
    if (!name.trim()) return (err.textContent = 'צריך שם');
    if (pw.length < 6) return (err.textContent = 'הסיסמה צריכה לפחות 6 תווים');
    if (pw !== pw2) return (err.textContent = 'הסיסמאות לא זהות');
    const b = $('button', e.target);
    busy(b, true);
    try { await DB.setupHead(name, pw); } catch (er) { err.textContent = DB.friendlyError(er); busy(b, false); }
  });
}

// ---------- app shell
const KID_TABS = [['tasks', 'משימות', '📋'], ['boxes', 'תיבות', '🎁'], ['items', 'האוסף', '🎒'], ['board', 'טבלה', '🏆']];
function managerTabs() {
  const t = [['review', 'בדיקה', '✅'], ['kids', 'ילדים', '🧒'], ['atasks', 'משימות', '📋']];
  if (canAddPeople()) t.push(['people', isHead() ? 'אנשים' : 'הורים', '👥']);
  t.push(['settings', 'הגדרות', '⚙️']);
  return t;
}

function loaded(key) {
  S.loaded[key] = true;
  if (isHead() && !S.migrated && S.loaded.users && S.loaded.tasks) {
    S.migrated = true;
    DB.migrate(S.users, S.tasks).catch(() => {});
  }
  renderAll();
}

function startApp() {
  S.subs.push(DB.watchUsers((u) => { S.users = u; loaded('users'); }));
  S.subs.push(DB.watchTasks((t) => { S.tasks = t; loaded('tasks'); }));
  S.subs.push(DB.watchGroups((g) => { S.groups = g.sort(byName); loaded('groups'); }));
  S.subs.push(DB.watchSettings((s) => { S.settings = s; loaded('settings'); }));
  S.subs.push(isKid()
    ? DB.watchMyCompletions(S.me.id, (c) => {
      // a manager just approved: celebrate on the kid's screen
      const was = new Map(S.comps.map((x) => [x.id, x]));
      if (S.loaded && S.loaded.comps) {
        const gain = c.filter((x) => x.status === 'approved' && x.credited === true && was.get(x.id) && !DB.isPaid(was.get(x.id)))
          .reduce((n, x) => n + x.points, 0);
        if (gain) setTimeout(() => fly(`+${gain} ⭐ +${gain} 🪙`), 300);
      }
      S.comps = c.sort((a, b) => b.atMs - a.atMs); loaded('comps');
    })
    : DB.watchCompletions((c) => { S.comps = c; loaded('comps'); }));
  const tabs = isKid() ? KID_TABS : managerTabs();
  root.className = 'shell ' + (isKid() ? 'kid' : 'admin');
  root.innerHTML = `<header class="top" id="top"></header><main id="view"></main>
    <nav class="tabs">${tabs.map(([id, label, ic]) => `<button data-tab="${id}"><span class="ic">${ic}</span><span>${label}</span><i class="dot" hidden></i></button>`).join('')}</nav>`;
  $$('.tabs button').forEach((b) => (b.onclick = () => setTab(b.dataset.tab)));
  setTab(tabs[0][0]);
}

function setTab(tab) {
  S.tab = tab;
  $$('.tabs button').forEach((b) => b.classList.toggle('on', b.dataset.tab === tab));
  // a fresh <main> per tab, so click handlers from the previous visit never stack up
  const old = $('#view');
  const v = old.cloneNode(false);
  old.replaceWith(v);
  v.innerHTML = SCAFFOLD[tab] ? SCAFFOLD[tab]() : '<div data-region="main"></div>';
  if (BIND[tab]) BIND[tab](v);
  window.scrollTo(0, 0);
  renderAll();
}

function renderAll() {
  if (!S.me || !$('#top')) return;
  renderTop();
  const r = $('#view [data-region="main"]');
  if (r && VIEWS[S.tab]) r.innerHTML = VIEWS[S.tab]();
  if (AFTER[S.tab]) AFTER[S.tab]();
  const dot = $('.tabs [data-tab="review"] .dot');
  if (dot) dot.hidden = !reviewList().open.length;
}

function avatar(u, size = '') {
  return owns(u, 'dragon') ? `<img class="pet ${size}" src="${ITEMS.dragon.img}" alt="דרקון">` : '';
}
function nameTag(u) {
  return `<span class="nm ${owns(u, 'crown') ? 'crowned' : ''}">${owns(u, 'crown') ? '<b class="cr">👑</b>' : ''}${esc(u.name)}</span>`;
}

function renderTop() {
  const me = S.me;
  $('#top').innerHTML = isKid()
    ? `${logo()}<div class="who">${avatar(me, 'sm')}${nameTag(me)}</div>
       <div class="pts" id="pts">${star}<b>${me.stars || 0}</b></div><div class="pts coins" id="coins">${coin}<b>${me.coins || 0}</b></div>`
    : `${logo()}<div class="who"><span class="role">${ROLES[roleOf(me)].name}</span> ${esc(me.name)}</div>`;
}

// the shared goal: per group, and one in the settings for kids who are not in a group
function goalOf(kid) {
  const g = kid && kid.groupId && groupOf(kid.groupId);
  if (g) return { key: 'g:' + g.id, title: g.goalTitle || 'הפרס של הקבוצה', target: g.goalTarget || 100, base: g.goalBase || 0, members: kids().filter((k) => k.groupId === g.id), label: g.name };
  const s = S.settings || {};
  return { key: 's', title: s.goalTitle || 'הפרס של כולם', target: s.goalTarget || 100, base: s.goalBase || 0,
    members: kids().filter((k) => !k.groupId || !groupOf(k.groupId)), label: 'ילדים בלי קבוצה' };
}
const goalTotal = (g) => g.members.reduce((a, k) => a + (k.stars || 0), 0) - g.base;
function goalCard(g, withLabel = false) {
  const total = goalTotal(g);
  const pct = Math.max(0, Math.min(100, (total / g.target) * 100));
  const done = total >= g.target;
  return `<section class="card goal ${done ? 'done' : ''}">
    <div class="goal-h"><span>🎁 ${esc(g.title)}${withLabel ? ` <span class="tag-in">${esc(g.label)}</span>` : ''}</span><b dir="ltr">${star} ${Math.max(0, total)} / ${g.target}</b></div>
    <div class="bar"><i style="width:${pct}%"></i></div>
    <small>${done ? 'הגעתם ליעד! כל הכבוד לכולם 🎉' : 'כל כוכב של כל אחד מקרב את כולם לפרס'}</small></section>`;
}
// goals a manager watches: the groups of their kids (and the no-group goal when it matters)
function myGoals() {
  const keys = new Map();
  for (const k of myKids()) { const g = goalOf(k); keys.set(g.key, g); }
  if (isTeacher() && S.me.groupId && groupOf(S.me.groupId)) { const g = goalOf({ groupId: S.me.groupId }); keys.set(g.key, g); }
  return [...keys.values()];
}

const VIEWS = {};
const SCAFFOLD = {};
const BIND = {};
const AFTER = {};

// ---------- KID: tasks
VIEWS.tasks = () => {
  const today = dayKey();
  const mine = S.comps.filter((c) => c.uid === S.me.id || (S.me.prevIds || []).includes(c.uid));
  const todays = new Map(mine.filter((c) => c.day === today).map((c) => [c.taskId, c]));
  const cancelled = mine.filter((c) => isOff(c) && Date.now() - c.atMs < 2 * CANCEL_MS);
  const pend = mine.filter(waiting);
  let h = goalCard(goalOf(S.me));
  if (pend.length) {
    const sum = pend.reduce((n, c) => n + c.points, 0);
    h += `<section class="card"><h3>מחכות לאישור</h3>${pend.map((c) => `<div class="live"><div class="timer">⏳</div>
      <div><b>${esc(c.title)}</b><small>${c.points} ⭐ ו-${c.points} 🪙 ייכנסו אחרי אישור</small></div></div>`).join('')}
      ${pend.length > 1 ? `<small>סך הכול מחכים לך ${sum} ⭐ ו-${sum} 🪙</small>` : ''}</section>`;
  }
  if (cancelled.length) {
    h += `<section class="card"><h3>לא אושרו</h3>${cancelled.map((c) => `<div class="live no"><div class="timer">✗</div>
      <div><b>${esc(c.title)}</b><small>${DB.isPaid(c) ? `המשימה בוטלה, וירדו ${c.points} ⭐ ו-${c.points} 🪙` : 'המשימה לא אושרה'}</small></div></div>`).join('')}</section>`;
  }
  const list = tasksFor(S.me);
  if (!list.length) return h + `<section class="card empty">עוד אין משימות. הן יופיעו כאן בקרוב.</section>`;
  for (const lv of LEVEL_ORDER) {
    const lvl = list.filter((t) => (t.level || 'easy') === lv);
    if (!lvl.length) continue;
    h += `<section class="card"><h3>${LEVELS[lv].icon} ${LEVELS[lv].name}</h3>${lvl.map((t) => {
      const c = todays.get(t.id);
      const btn = !c ? `<button class="btn small go" data-done="${t.id}">סיימתי!</button>`
        : isOff(c) ? '<span class="chip bad">לא אושר</span>'
          : waiting(c) ? '<span class="chip warn">⏳ מחכה</span>'
            : '<span class="chip ok">✓ היום</span>';
      return `<div class="task ${c ? 'did' : ''}"><div class="t-name">${esc(t.title)}</div><span class="chip pair">${t.points}${star}${t.points}${coin}</span>${btn}</div>`;
    }).join('')}</section>`;
  }
  return h + `<p class="lead small">כל משימה אפשר לסמן פעם אחת ביום.</p>`;
};
BIND.tasks = (v) => v.addEventListener('click', async (e) => {
  const b = e.target.closest('[data-done]');
  if (!b) return;
  const t = S.tasks.find((x) => x.id === b.dataset.done);
  if (!t) return;
  const seenKey = `slit-done-seen2-${S.me.id}`;
  let seen = false;
  try { seen = localStorage.getItem(seenKey) === '1'; } catch {}
  if (!seen) {
    const ok = await ask({ title: 'סיימת את המשימה?', text: `<b>${esc(t.title)}</b><br>מקבלים עכשיו ${t.points} ⭐ ו-${t.points} 🪙. אם המשימה לא בוצעה, מבוגר יכול לבטל אותה עד מחר באותה שעה.`, ok: 'כן, סיימתי!', cancel: 'עוד לא' });
    if (!ok) return;
    try { localStorage.setItem(seenKey, '1'); } catch {}
  }
  busy(b, true);
  try {
    await DB.completeTask(S.me, t);
    fly(`+${t.points} ⭐ +${t.points} 🪙`);
  } catch (er) { toast(DB.friendlyError(er), 'bad'); busy(b, false); }
});

function fly(text) {
  const f = document.createElement('div');
  f.className = 'fly';
  f.textContent = text;
  document.body.appendChild(f);
  setTimeout(() => f.remove(), 1400);
  for (const id of ['#pts', '#coins']) {
    const p = $(id);
    if (p) { p.classList.remove('pop'); void p.offsetWidth; p.classList.add('pop'); }
  }
}

// ---------- KID: boxes
VIEWS.boxes = () => `<p class="lead">בוחרים תיבה, נוקשים עליה עד שהיא נפתחת, ומגלים מה יש בפנים!</p>
  <div class="boxes">${BOX_ORDER.map((id) => {
    const b = BOXES[id];
    const lack = b.cost - (S.me.coins || 0);
    return `<button class="box-card ${lack > 0 ? 'locked' : ''}" data-box="${id}" style="--glow:${b.glow}">
      <img src="${b.img}" alt=""><b>${b.name}</b>
      <span class="chip">${b.cost} ${coin}</span><small>${b.taps} נקישות</small>
      ${lack > 0 ? `<em>חסרים עוד ${lack} 🪙</em>` : ''}</button>`;
  }).join('')}</div>
  <section class="card odds"><h3>מה יכול לצאת?</h3><div class="rar">${ITEM_ORDER.map((i) => {
    const it = ITEMS[i];
    return `<span style="--c:${RARITIES[it.rarity].color}"><img src="${it.img}" alt="">${RARITIES[it.rarity].name}</span>`;
  }).join('')}</div><small>ככל שהתיבה יקרה יותר, יש יותר סיכוי לפריט נדיר. קונים במטבעות, והכוכבים נשארים.</small></section>`;
BIND.boxes = (v) => v.addEventListener('click', (e) => {
  const b = e.target.closest('[data-box]');
  if (!b) return;
  const box = BOXES[b.dataset.box];
  if ((S.me.coins || 0) < box.cost) return toast(`צריך ${box.cost} מטבעות לתיבה הזאת`, 'bad');
  openBoxFlow(b.dataset.box);
});

function openBoxFlow(boxId) {
  if ($('.overlay')) return;
  const box = BOXES[boxId];
  let taps = 0;
  let opening = false;
  const ov = document.createElement('div');
  ov.className = 'overlay';
  ov.style.setProperty('--glow', box.glow);
  ov.innerHTML = `<button class="x" aria-label="סגירה">✕</button>
    <h2>${box.name}</h2>
    <button class="stage" aria-label="נקישה על התיבה"><i class="rays"></i><i class="halo"></i><img class="the-box" src="${box.img}" alt=""></button>
    <div class="taps"><b>0</b> / ${box.taps} נקישות</div><p class="hint">👆 תן נקישה לתיבה!</p>`;
  document.body.appendChild(ov);
  document.body.classList.add('noscroll');
  const close = () => { ov.remove(); document.body.classList.remove('noscroll'); };
  $('.x', ov).onclick = () => { if (!opening) close(); };
  const stage = $('.stage', ov);
  const img = $('.the-box', ov);
  stage.onclick = async () => {
    if (opening) return;
    taps++;
    $('.taps b', ov).textContent = taps;
    ov.style.setProperty('--power', (taps / box.taps).toFixed(2));
    img.classList.remove('shake'); void img.offsetWidth; img.classList.add('shake');
    if (navigator.vibrate) navigator.vibrate(30);
    if (taps < box.taps) {
      $('.hint', ov).textContent = taps === box.taps - 1 ? 'עוד נקישה אחת!' : 'עוד! עוד!';
      return;
    }
    opening = true;
    $('.hint', ov).textContent = 'נפתחת...';
    const itemId = rollItem(boxId);
    try {
      if ((S.me.coins || 0) < box.cost) throw { code: 'not-enough' };
      await DB.openBox(S.me, boxId, itemId);
    } catch (er) {
      toast(er.code === 'not-enough' ? 'אין מספיק מטבעות' : DB.friendlyError(er), 'bad');
      close();
      return;
    }
    ov.classList.add('burst');
    setTimeout(() => reveal(ov, itemId, boxId, close), 650);
  };
}

function reveal(ov, itemId, boxId, close) {
  const it = ITEMS[itemId];
  const r = RARITIES[it.rarity];
  const box = BOXES[boxId];
  ov.classList.remove('burst');
  ov.classList.add('revealed');
  ov.style.setProperty('--rc', r.color);
  const again = (S.me.coins || 0) >= box.cost;
  ov.innerHTML = `<i class="rays big"></i><div class="prize">
    <small>קיבלת</small><img src="${it.img}" alt=""><h2>${it.name}</h2>
    <span class="rarity" style="--c:${r.color}">${r.name}</span><p>${it.use}</p>
    <div class="row-btns">${again ? `<button class="btn primary" data-again>עוד ${box.name}</button>` : ''}
    <button class="btn ${again ? 'ghost light' : 'primary'}" data-close>יופי!</button></div></div>`;
  if (['epic', 'legendary', 'rare'].includes(it.rarity)) confetti(ov, it.rarity === 'legendary' ? 90 : 50);
  $('[data-close]', ov).onclick = close;
  const a = $('[data-again]', ov);
  if (a) a.onclick = () => { close(); openBoxFlow(boxId); };
}

function confetti(host, n) {
  const colors = ['#ffcc33', '#ff5d8f', '#4ade80', '#60a5fa', '#c084fc', '#fb923c'];
  for (let i = 0; i < n; i++) {
    const c = document.createElement('i');
    c.className = 'conf';
    c.style.cssText = `left:${Math.random() * 100}%;background:${colors[i % colors.length]};animation-delay:${Math.random() * 0.4}s;animation-duration:${1.6 + Math.random() * 1.4}s;--dx:${(Math.random() - 0.5) * 160}px;transform:rotate(${Math.random() * 360}deg)`;
    host.appendChild(c);
  }
}

// ---------- KID: items
VIEWS.items = () => {
  const items = S.me.items || {};
  const got = ITEM_ORDER.filter((i) => items[i] > 0).length;
  return `<p class="lead">מצאת ${got} מתוך ${ITEM_ORDER.length} סוגי פריטים</p><div class="items">${ITEM_ORDER.map((i) => {
    const it = ITEMS[i];
    const n = items[i] || 0;
    const r = RARITIES[it.rarity];
    return `<div class="item ${n ? '' : 'none'}" style="--c:${r.color}">
      <img src="${it.img}" alt="">${n ? `<span class="count" dir="ltr">×${n}</span>` : ''}
      <b>${it.name}</b><span class="rarity" style="--c:${r.color}">${r.name}</span>
      <small>${it.use}${it.soon ? ' <em>(בקרוב)</em>' : ''}</small></div>`;
  }).join('')}</div><div class="foot"><button class="btn ghost light small" id="kidOut">יציאה</button></div>`;
};
document.addEventListener('click', (e) => { if (e.target.id === 'kidOut') DB.logout(); });

// ---------- KID: board (the kid's group)
VIEWS.board = () => {
  const g = goalOf(S.me);
  const list = g.members.slice().sort((a, b) => (b.stars || 0) - (a.stars || 0) || byName(a, b));
  return goalCard(g) + `<section class="card"><h3>🏆 טבלת הכוכבים</h3><ol class="board">${list.map((k, i) => `
    <li class="${k.id === S.me.id ? 'me' : ''}"><span class="rank">${i + 1}</span>${avatar(k, 'xs')}${nameTag(k)}<b>${k.stars || 0} ${star}</b></li>`).join('')}</ol>
    <small>כוכבים נשארים תמיד, גם אחרי שקונים תיבות במטבעות.</small></section>`;
};

// ---------- MANAGERS: review
function reviewList() {
  if (!S.me || isKid()) return { open: [], rest: [] };
  const ids = new Set(myKids().flatMap((k) => [k.id, ...(k.prevIds || [])]));
  const mine = S.comps.filter((c) => isHead() || ids.has(c.uid));
  const open = mine.filter((c) => waiting(c) || (c.status === 'pending' && canUndo(c)));
  return { open, rest: mine.filter((c) => !open.includes(c)).slice(0, 40) };
}
VIEWS.review = () => {
  const { open, rest } = reviewList();
  const row = (c) => {
    const left = Math.ceil((CANCEL_MS - (Date.now() - c.okMs)) / 3600e3);
    let st;
    if (isOff(c)) st = `<span class="chip bad">${DB.isPaid(c) ? 'בוטל' : 'לא אושר'}</span>`;
    else if (waiting(c)) st = '<span class="chip warn">⏳ מחכה לאישור</span>';
    else if (canUndo(c)) st = `<span class="chip ${c.status === 'approved' ? 'ok' : 'warn'}">${c.status === 'approved' ? 'אושר · ' : ''}אפשר לבטל עוד ${left === 1 ? 'שעה' : left + ' שעות'}</span>`;
    else st = '<span class="chip ok">אושר</span>';
    const act = `<div class="row-btns tight">${c.status === 'pending' ? `<button class="btn small go" data-ok="${c.id}">✓ אישור</button>` : ''}
      ${canCancel(c) ? `<button class="btn small danger" data-no="${c.id}">${waiting(c) ? '✗ לא אושר' : '✗ ביטול'}</button>` : ''}</div>`;
    return `<div class="rev"><div><b>${esc(c.name)}</b> · ${esc(c.title)} <span class="plus">+${c.points}</span><small>${ago(c.atMs)}</small></div>${st}${act}</div>`;
  };
  return `<section class="card"><h3>מה בוצע היום</h3>${open.length ? open.map(row).join('') : '<p class="empty">אין כרגע משימות לבדוק.</p>'}
    <small>הכוכבים והמטבעות נכנסים לילד מיד. אם משימה לא בוצעה, אפשר לבטל אותה עד 24 שעות אחרי.</small></section>
    <section class="card"><h3>היסטוריה</h3>${rest.length ? rest.map(row).join('') : '<p class="empty">עוד אין משימות.</p>'}</section>`;
};
BIND.review = (v) => v.addEventListener('click', async (e) => {
  const b = e.target.closest('[data-ok],[data-no]');
  if (!b) return;
  const c = S.comps.find((x) => x.id === (b.dataset.ok || b.dataset.no));
  if (!c) return;
  const kid = userById(c.uid);
  if (b.dataset.no) {
    const paid = DB.isPaid(c);
    const y = await ask({ title: paid ? 'לבטל את המשימה?' : 'לא לאשר את המשימה?', text: `${esc(c.name)} · ${esc(c.title)}<br>${paid ? `ירדו ${c.points} ⭐ ו-${c.points} 🪙.` : 'הילד לא יקבל עליה כוכבים ומטבעות.'}`, ok: paid ? 'כן, לבטל' : 'כן, לא לאשר', danger: true });
    if (!y) return;
  }
  busy(b, true);
  try {
    if (b.dataset.ok) await DB.approveCompletion(c, kid, S.me.id); else await DB.cancelCompletion(c, kid, S.me.id);
    toast(b.dataset.ok ? (DB.isPaid(c) ? 'אושר' : `אושר · ${c.points} ⭐ נכנסו ל${c.name}`) : 'בוטל');
  } catch (er) { toast(DB.friendlyError(er), 'bad'); busy(b, false); }
});

// ---------- MANAGERS: kids
const groupOptions = (withNone = true) => [...(withNone ? [['', 'בלי קבוצה']] : []), ...S.groups.map((g) => [g.id, g.name])];
SCAFFOLD.kids = () => (canAddPeople() ? `<section class="card"><h3>➕ הוספת ילד</h3>
  <form id="addKid" class="inline" novalidate><input name="name" placeholder="שם" autocomplete="off" required>
  <input name="pw" type="password" placeholder="סיסמה (6 תווים לפחות)" autocomplete="new-password" required>
  ${isHead() ? '<select name="group" id="kidGroup" aria-label="קבוצה"></select>' : ''}
  <button class="btn primary">הוספה</button></form>
  <small>הילד נכנס עם השם והסיסמה האלה.</small></section>` : '') + '<div data-region="main"></div>';
AFTER.kids = () => fillSelect($('#kidGroup'), groupOptions());
function fillSelect(sel, opts) {
  if (!sel) return;
  const sig = JSON.stringify(opts);
  if (sel.dataset.sig === sig) return;
  const keep = sel.value;
  sel.innerHTML = opts.map(([v, l]) => `<option value="${esc(v)}">${esc(l)}</option>`).join('');
  sel.dataset.sig = sig;
  if (opts.some(([v]) => v === keep)) sel.value = keep;
}
VIEWS.kids = () => {
  const list = myKids().sort((a, b) => (b.stars || 0) - (a.stars || 0) || byName(a, b));
  if (!list.length) return `<section class="card empty">${canAddPeople() ? 'עוד אין ילדים. מוסיפים אותם בטופס למעלה.'
    : 'עוד לא חיברו אליך ילדים. המורה או המנהל הראשי מחברים אותם.'}</section>`;
  return myGoals().map((g) => goalCard(g, myGoals().length > 1)).join('') + `<section class="card"><h3>הילדים (${list.length})</h3>${list.map((k) => {
    const parents = (k.parentIds || []).map((id) => userById(id)?.name).filter(Boolean);
    const g = groupOf(k.groupId);
    return `<div class="kid"><div>${avatar(k, 'xs')}${nameTag(k)}<small>${k.stars || 0} ⭐ · ${k.coins || 0} 🪙 · ${itemCount(k)} פריטים</small>
      <small class="sub">${g ? `קבוצה: ${esc(g.name)}` : 'בלי קבוצה'}${parents.length ? ` · הורים: ${esc(parents.join(', '))}` : ''}</small></div>
      <div class="row-btns tight"><button class="btn small ghost" data-adj="${k.id}">± כוכבים</button>
      ${canAddPeople() ? `<button class="btn small ghost" data-par="${k.id}">הורים</button>` : ''}
      ${isHead() ? `<button class="btn small ghost" data-grp="${k.id}">קבוצה</button>` : ''}
      ${canAddPeople() ? `<button class="btn small ghost" data-pw="${k.id}">סיסמה חדשה</button>
      <button class="btn small danger ghost" data-rm="${k.id}">הסרה</button>` : ''}</div></div>`;
  }).join('')}</section>`;
};
BIND.kids = (v) => {
  const f = $('#addKid', v);
  if (f) f.addEventListener('submit', async (e) => {
    e.preventDefault();
    const name = f.name.value;
    const pw = f.pw.value;
    if (!name.trim() || !pw) return toast('צריך שם וסיסמה', 'bad');
    const groupId = isHead() ? (f.group.value || null) : S.me.groupId;
    const b = $('button', f);
    busy(b, true);
    try { await DB.createUser(name, pw, 'kid', { groupId }, S.users); f.name.value = ''; f.pw.value = ''; toast(`${DB.normName(name)} נוסף 🎉`); }
    catch (er) { toast(DB.friendlyError(er), 'bad'); }
    busy(b, false);
  });
  v.addEventListener('click', async (e) => {
    const t = e.target.closest('[data-adj],[data-par],[data-grp],[data-pw],[data-rm]');
    if (!t) return;
    const k = userById(t.dataset.adj || t.dataset.par || t.dataset.grp || t.dataset.pw || t.dataset.rm);
    if (!k) return;
    try {
      if (t.dataset.adj) {
        const r = await ask({ title: `בונוס או תיקון ל${k.name}`, text: 'מספר חיובי מוסיף כוכבים ומטבעות, שלילי מוריד (למשל ‎-5).', fields: [{ name: 'd', label: 'כמה', type: 'number' }], ok: 'עדכון' });
        const d = r && parseInt(r.d, 10);
        if (!d) return;
        await DB.adjustKid(k, d);
        toast('עודכן');
      } else if (t.dataset.par) {
        const choices = parentChoices();
        const r = await ask({ title: `ההורים של ${k.name}`, fields: [{ name: 'p', label: 'מי ההורים?', type: 'checks', value: k.parentIds || [],
          options: choices.map((p) => [p.id, p.name]), empty: 'עוד אין הורים. מוסיפים אותם בלשונית ' + (isHead() ? '"אנשים"' : '"הורים"') + '.' }], ok: 'שמירה' });
        if (!r) return;
        const outside = (k.parentIds || []).filter((id) => !choices.some((p) => p.id === id));
        await DB.updateUser(k.id, { parentIds: [...outside, ...r.p] });
        toast('נשמר');
      } else if (t.dataset.grp) {
        const r = await ask({ title: `הקבוצה של ${k.name}`, fields: [{ name: 'g', label: 'קבוצה', type: 'select', value: k.groupId || '', options: groupOptions() }], ok: 'שמירה' });
        if (!r) return;
        await DB.updateUser(k.id, { groupId: r.g || null });
        toast('נשמר');
      } else if (t.dataset.pw) {
        await newPassword(k);
      } else {
        const r = await ask({ title: `להסיר את ${k.name}?`, text: 'הכוכבים, המטבעות והפריטים יימחקו.', ok: 'הסרה', danger: true });
        if (!r) return;
        await DB.removeUser(k, S.users);
        toast('הוסר');
      }
    } catch (er) { toast(DB.friendlyError(er), 'bad'); }
  });
};
async function newPassword(u) {
  const r = await ask({ title: `סיסמה חדשה ל${u.name}`, text: u.role === 'kid' ? 'הכוכבים, המטבעות והפריטים נשמרים.' : '', fields: [{ name: 'pw', label: 'סיסמה חדשה (6 תווים לפחות)', type: 'password' }], ok: 'שמירה' });
  if (!r) return;
  await DB.resetPassword(u, r.pw, S.users, S.tasks);
  toast('הסיסמה עודכנה');
}

// ---------- MANAGERS: tasks
function targetOptions() {
  const o = [];
  if (isHead()) {
    o.push(['all', 'כל הילדים']);
    S.groups.forEach((g) => o.push(['g:' + g.id, `הקבוצה ${g.name}`]));
  } else if (isTeacher() && S.me.groupId && groupOf(S.me.groupId)) {
    o.push(['g:' + S.me.groupId, `כל הקבוצה (${groupOf(S.me.groupId).name})`]);
  }
  myKids().sort(byName).forEach((k) => o.push(['k:' + k.id, `רק ל${k.name}`]));
  return o;
}
function parseTarget(v) {
  if (v === 'all') return { scope: 'all' };
  if (v.startsWith('g:')) return { scope: 'group', groupId: v.slice(2) };
  return { scope: 'kid', kidId: v.slice(2) };
}
SCAFFOLD.atasks = () => `<section class="card"><h3>➕ משימה חדשה</h3>
  <form id="addTask" class="stack" novalidate><input name="title" placeholder="מה צריך לעשות?" autocomplete="off" required>
  <div class="inline"><select name="level">${LEVEL_ORDER.map((l) => `<option value="${l}">${LEVELS[l].name.replace('משימות ', '')}</option>`).join('')}</select>
  <input name="points" type="number" min="1" max="100" value="${LEVELS.easy.points}" aria-label="כוכבים"><span class="unit">⭐</span></div>
  <div class="inline"><select name="target" id="taskTarget" aria-label="למי"></select><button class="btn primary">הוספה</button></div></form></section><div data-region="main"></div>`;
AFTER.atasks = () => fillSelect($('#taskTarget'), targetOptions());
function tasksISee() {
  if (isHead()) return S.tasks;
  const mk = myKids();
  return S.tasks.filter((t) => t.createdBy === S.me.id || mk.some((k) => tasksFor(k).includes(t))
    || (isTeacher() && t.scope === 'group' && t.groupId === S.me.groupId));
}
VIEWS.atasks = () => {
  const list = tasksISee();
  if (!list.length) return `<section class="card empty">עוד אין משימות.</section>`;
  const groups = new Map();
  for (const t of list) { const l = scopeLabel(t); if (!groups.has(l)) groups.set(l, []); groups.get(l).push(t); }
  return [...groups.entries()].map(([label, ts]) => `<section class="card"><h3>${esc(label)}</h3>${ts
    .sort((a, b) => LEVEL_ORDER.indexOf(a.level || 'easy') - LEVEL_ORDER.indexOf(b.level || 'easy')).map((t) => `
    <div class="task"><div class="t-name">${LEVELS[t.level || 'easy'].icon} ${esc(t.title)}</div><span class="chip">${t.points} ${star}</span>
    ${canEditTask(t) ? `<div class="row-btns tight"><button class="btn small ghost" data-edit="${t.id}">עריכה</button><button class="btn small danger ghost" data-del="${t.id}">מחיקה</button></div>` : ''}</div>`).join('')}</section>`).join('');
};
BIND.atasks = (v) => {
  const f = $('#addTask', v);
  f.level.onchange = () => (f.points.value = LEVELS[f.level.value].points);
  f.addEventListener('submit', async (e) => {
    e.preventDefault();
    const title = f.title.value.trim();
    const pts = parseInt(f.points.value, 10);
    if (!title) return toast('צריך לכתוב משימה', 'bad');
    if (!(pts >= 1 && pts <= 100)) return toast('כוכבים: בין 1 ל-100', 'bad');
    if (!f.target.value) return toast('צריך לבחור למי המשימה', 'bad');
    try { await DB.addTask({ title, level: f.level.value, points: pts, ...parseTarget(f.target.value) }, S.me.id); f.title.value = ''; toast('נוספה'); }
    catch (er) { toast(DB.friendlyError(er), 'bad'); }
  });
  v.addEventListener('click', async (e) => {
    const t = e.target.closest('[data-edit],[data-del]');
    if (!t) return;
    const task = S.tasks.find((x) => x.id === (t.dataset.edit || t.dataset.del));
    if (!task) return;
    try {
      if (t.dataset.edit) {
        const r = await ask({ title: 'עריכת משימה', fields: [{ name: 'title', label: 'המשימה', value: task.title }, { name: 'points', label: 'כוכבים', type: 'number', value: task.points, min: 1 }], ok: 'שמירה' });
        if (!r) return;
        const pts = parseInt(r.points, 10);
        if (!(pts >= 1 && pts <= 100)) return toast('כוכבים: בין 1 ל-100', 'bad');
        await DB.updateTask(task.id, { title: r.title.trim(), points: pts });
      } else {
        if (!(await ask({ title: 'למחוק את המשימה?', text: esc(task.title), ok: 'מחיקה', danger: true }))) return;
        await DB.deleteTask(task.id);
      }
    } catch (er) { toast(DB.friendlyError(er), 'bad'); }
  });
};

// ---------- HEAD / TEACHER: people
SCAFFOLD.people = () => `<section class="card"><div class="row-btns">
  ${isHead() ? '<button class="btn primary small" data-new="group">➕ קבוצה</button><button class="btn primary small" data-new="teacher">➕ מורה</button>' : ''}
  <button class="btn primary small" data-new="parent">➕ הורה</button>
  ${isHead() ? '<button class="btn ghost small" data-new="head">➕ מנהל ראשי</button>' : ''}</div></section><div data-region="main"></div>`;
function personRow(u) {
  let info = '';
  if (roleOf(u) === 'teacher') info = groupOf(u.groupId) ? `מורה של ${esc(groupOf(u.groupId).name)}` : 'עוד בלי קבוצה';
  if (roleOf(u) === 'parent') {
    const ks = kids().filter((k) => (k.parentIds || []).includes(u.id)).map((k) => k.name);
    info = ks.length ? `ההורה של ${esc(ks.join(', '))}` : 'עוד לא מחובר לילדים';
  }
  const self = u.id === S.me.id;
  return `<div class="kid"><div>${esc(u.name)}${self ? ' <span class="tag-in">אני</span>' : ''}${info ? `<small>${info}</small>` : ''}</div>
    ${self ? '' : `<div class="row-btns tight">
    ${roleOf(u) === 'parent' ? `<button class="btn small ghost" data-kids="${u.id}">ילדים</button>` : ''}
    ${roleOf(u) === 'teacher' && isHead() ? `<button class="btn small ghost" data-tgrp="${u.id}">קבוצה</button>` : ''}
    <button class="btn small ghost" data-pw="${u.id}">סיסמה חדשה</button>
    <button class="btn small danger ghost" data-rm="${u.id}">הסרה</button></div>`}</div>`;
}
VIEWS.people = () => {
  if (isTeacher() && !groupOf(S.me.groupId)) return `<section class="card empty">עוד לא שייכו אותך לקבוצה. המנהל הראשי עושה את זה.</section>`;
  let h = '';
  if (isHead()) {
    h += `<section class="card"><h3>קבוצות (${S.groups.length})</h3>${S.groups.length ? S.groups.map((g) => {
      const n = kids().filter((k) => k.groupId === g.id).length;
      const ts = people('teacher').filter((t) => t.groupId === g.id).map((t) => t.name);
      return `<div class="kid"><div>${esc(g.name)}<small>${n} ילדים${ts.length ? ` · מורים: ${esc(ts.join(', '))}` : ''}</small></div>
        <div class="row-btns tight"><button class="btn small ghost" data-gname="${g.id}">שינוי שם</button>
        ${n || ts.length ? '' : `<button class="btn small danger ghost" data-gdel="${g.id}">מחיקה</button>`}</div></div>`;
    }).join('') : '<p class="empty">עוד אין קבוצות. קבוצה היא כיתה או חוג, ולכל קבוצה טבלה ופרס משותף משלה.</p>'}</section>`;
    h += `<section class="card"><h3>מנהלים ראשיים</h3>${people('head').sort(byName).map(personRow).join('')}</section>`;
    const ts = people('teacher').sort(byName);
    h += `<section class="card"><h3>מורים (${ts.length})</h3>${ts.length ? ts.map(personRow).join('') : '<p class="empty">עוד אין מורים.</p>'}</section>`;
  }
  const mk = myKids();
  const ps = (isHead() ? people('parent') : people('parent').filter((p) => p.groupId === S.me.groupId
    || mk.some((k) => (k.parentIds || []).includes(p.id)))).sort(byName);
  h += `<section class="card"><h3>הורים (${ps.length})</h3>${ps.length ? ps.map(personRow).join('') : '<p class="empty">עוד אין הורים.</p>'}</section>`;
  return h;
};
BIND.people = (v) => v.addEventListener('click', async (e) => {
  const t = e.target.closest('[data-new],[data-kids],[data-tgrp],[data-pw],[data-rm],[data-gname],[data-gdel]');
  if (!t) return;
  try {
    if (t.dataset.new === 'group') {
      const r = await ask({ title: 'קבוצה חדשה', fields: [{ name: 'name', label: 'שם הקבוצה (למשל כיתה ג׳2)' }], ok: 'הוספה' });
      if (!r) return;
      await DB.addGroup(r.name);
      return toast('נוספה');
    }
    if (t.dataset.new) {
      const role = t.dataset.new;
      const fields = [{ name: 'name', label: 'שם' }, { name: 'pw', label: 'סיסמה (6 תווים לפחות)', type: 'password' }];
      if (role === 'teacher') fields.push({ name: 'g', label: 'הקבוצה שלו', type: 'select', value: '', options: groupOptions(false) });
      if (role === 'parent') {
        if (isHead()) fields.push({ name: 'g', label: 'קבוצה (בשביל המורה שלה)', type: 'select', value: '', options: groupOptions() });
        fields.push({ name: 'kids', label: 'הילדים שלו', type: 'checks', options: myKids().sort(byName).map((k) => [k.id, k.name]), empty: 'עוד אין ילדים' });
      }
      if (role === 'teacher' && !S.groups.length) return toast('קודם מוסיפים קבוצה', 'bad');
      const r = await ask({ title: `${ROLES[role].name} חדש`, text: 'נכנסים עם השם והסיסמה האלה.', fields, ok: 'הוספה' });
      if (!r) return;
      const groupId = isTeacher() ? S.me.groupId : (r.g || null);
      await DB.createUser(r.name, r.pw, role, role === 'head' ? {} : { groupId, kidIds: r.kids || [] }, S.users);
      return toast(`${DB.normName(r.name)} נוסף`);
    }
    if (t.dataset.gname || t.dataset.gdel) {
      const g = groupOf(t.dataset.gname || t.dataset.gdel);
      if (!g) return;
      if (t.dataset.gname) {
        const r = await ask({ title: 'שם הקבוצה', fields: [{ name: 'name', label: 'שם', value: g.name }], ok: 'שמירה' });
        if (r) await DB.updateGroup(g.id, { name: DB.normName(r.name) });
      } else if (await ask({ title: `למחוק את ${g.name}?`, ok: 'מחיקה', danger: true })) await DB.deleteGroup(g.id);
      return;
    }
    const u = userById(t.dataset.kids || t.dataset.tgrp || t.dataset.pw || t.dataset.rm);
    if (!u) return;
    if (t.dataset.kids) {
      const choices = myKids().sort(byName);
      const linked = choices.filter((k) => (k.parentIds || []).includes(u.id)).map((k) => k.id);
      const r = await ask({ title: `הילדים של ${u.name}`, fields: [{ name: 'k', label: 'מי הילדים?', type: 'checks', value: linked, options: choices.map((k) => [k.id, k.name]), empty: 'עוד אין ילדים' }], ok: 'שמירה' });
      if (!r) return;
      await Promise.all(choices.filter((k) => r.k.includes(k.id) !== linked.includes(k.id)).map((k) => DB.updateUser(k.id, {
        parentIds: r.k.includes(k.id) ? [...(k.parentIds || []), u.id] : (k.parentIds || []).filter((p) => p !== u.id) })));
      toast('נשמר');
    } else if (t.dataset.tgrp) {
      const r = await ask({ title: `הקבוצה של ${u.name}`, fields: [{ name: 'g', label: 'קבוצה', type: 'select', value: u.groupId || '', options: groupOptions() }], ok: 'שמירה' });
      if (r) { await DB.updateUser(u.id, { groupId: r.g || null }); toast('נשמר'); }
    } else if (t.dataset.pw) {
      await newPassword(u);
    } else if (await ask({ title: `להסיר את ${u.name}?`, ok: 'הסרה', danger: true })) {
      await DB.removeUser(u, S.users);
      toast('הוסר');
    }
  } catch (er) { toast(DB.friendlyError(er), 'bad'); }
});

// ---------- MANAGERS: settings
function editableGoals() {
  const list = [];
  if (isHead()) {
    S.groups.forEach((g) => list.push(goalOf({ groupId: g.id })));
    if (!S.groups.length || kids().some((k) => !k.groupId || !groupOf(k.groupId))) list.push(goalOf(null));
  } else if (isTeacher() && groupOf(S.me.groupId)) list.push(goalOf({ groupId: S.me.groupId }));
  return list;
}
SCAFFOLD.settings = () => `${editableGoals().map((g) => `<section class="card"><h3>🎁 הפרס המשותף · ${esc(g.label)}</h3>
  <form class="stack goalf" data-goal="${g.key}" novalidate><label class="field"><span>מה הפרס?</span><input name="title" value="${esc(g.title)}"></label>
  <label class="field"><span>כמה כוכבים צריך כולם ביחד</span><input name="target" type="number" min="10" value="${g.target}"></label>
  <div class="row-btns"><button class="btn primary">שמירה</button><button type="button" class="btn ghost" data-reset="${g.key}">מתחילים יעד חדש מאפס</button></div></form></section>`).join('')}
  <div data-region="main"></div>
  <section class="card"><h3>החשבון שלי</h3><div class="row-btns"><button class="btn ghost" id="myPw">שינוי סיסמה</button><button class="btn danger ghost" id="out">יציאה</button></div></section>
  <section class="card"><h3>הקישור לאפליקציה</h3><p class="mono">${esc(location.origin + location.pathname)}</p><small>כל אחד נכנס עם השם והסיסמה שקיבל.</small></section>`;
VIEWS.settings = () => myGoals().map((g) => goalCard(g, true)).join('');
const saveGoal = (key, data) => (key === 's' ? DB.updateSettings(data) : DB.updateGroup(key.slice(2), data));
const goalByKey = (key) => (key === 's' ? goalOf(null) : goalOf({ groupId: key.slice(2) }));
BIND.settings = (v) => {
  $$('.goalf', v).forEach((f) => f.addEventListener('submit', async (e) => {
    e.preventDefault();
    const target = parseInt(f.target.value, 10);
    if (!(target >= 10)) return toast('יעד: לפחות 10 כוכבים', 'bad');
    try { await saveGoal(f.dataset.goal, { goalTitle: f.title.value.trim() || 'הפרס של כולם', goalTarget: target }); toast('נשמר'); }
    catch (er) { toast(DB.friendlyError(er), 'bad'); }
  }));
  v.addEventListener('click', async (e) => {
    const r = e.target.closest('[data-reset]');
    if (!r) return;
    if (!(await ask({ title: 'להתחיל יעד חדש?', text: 'המונה של הפרס המשותף יחזור ל-0. הכוכבים של כל ילד נשארים.', ok: 'כן, מתחילים' }))) return;
    const g = goalByKey(r.dataset.reset);
    try { await saveGoal(r.dataset.reset, { goalBase: g.base + goalTotal(g) }); toast('יעד חדש התחיל'); } catch (er) { toast(DB.friendlyError(er), 'bad'); }
  });
  $('#myPw', v).onclick = async () => {
    const r = await ask({ title: 'סיסמה חדשה', fields: [{ name: 'pw', label: 'סיסמה חדשה (6 תווים לפחות)', type: 'password' }], ok: 'שמירה' });
    if (!r) return;
    try { await DB.changeMyPassword(r.pw); toast('הסיסמה עודכנה'); }
    catch (er) { toast(er.code && er.code.includes('recent-login') ? 'צריך לצאת ולהיכנס שוב, ואז לנסות' : DB.friendlyError(er), 'bad'); }
  };
  $('#out', v).onclick = DB.logout;
};

// refresh once a minute: a new day opens the tasks again, the 24 hours run out
setInterval(() => { if (!$('.modal') && !$('.overlay')) renderAll(); }, 60000);
