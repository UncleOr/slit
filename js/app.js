import * as DB from './db.js?v=4';
import { ITEMS, ITEM_ORDER, RARITIES, BOXES, BOX_ORDER, LEVELS, LEVEL_ORDER, rollItem, REVIEW_MS } from './game.js?v=4';

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const root = $('#app');

const S = { me: null, users: [], tasks: [], comps: [], settings: null, tab: null, subs: [], uid: null };
const kids = () => S.users.filter((u) => u.role === 'kid');
const owns = (u, item) => ((u && u.items) || {})[item] > 0;

// ---------- small helpers
function toast(msg, kind = '') {
  const t = document.createElement('div');
  t.className = 'toast ' + kind;
  t.textContent = msg;
  $('#toasts').appendChild(t);
  setTimeout(() => t.classList.add('out'), 2600);
  setTimeout(() => t.remove(), 3100);
}
const fmtTimer = (ms) => {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};
function ago(ms) {
  const m = Math.floor((Date.now() - ms) / 60000);
  if (m < 1) return 'עכשיו';
  if (m < 60) return m === 1 ? 'לפני דקה' : `לפני ${m} דקות`;
  const h = Math.floor(m / 60);
  if (h < 24) return h === 1 ? 'לפני שעה' : `לפני ${h} שעות`;
  const d = Math.floor(h / 24);
  return d === 1 ? 'אתמול' : `לפני ${d} ימים`;
}
const inWindow = (c) => c.status === 'pending' && Date.now() - c.atMs < REVIEW_MS;
const star = '<span class="st" aria-hidden="true">⭐</span>';

function busy(btn, on) {
  if (!btn) return;
  btn.disabled = on;
  btn.classList.toggle('busy', on);
}

// modal form: ask({title, text, fields:[{name,label,type,value,min}], ok, danger}) -> values | null
function ask({ title, text = '', fields = [], ok = 'אישור', cancel = 'ביטול', danger = false }) {
  return new Promise((resolve) => {
    const m = document.createElement('div');
    m.className = 'modal';
    m.innerHTML = `<form class="modal-card" novalidate>
      <h3>${esc(title)}</h3>${text ? `<p>${text}</p>` : ''}
      ${fields.map((f) => `<label class="field"><span>${esc(f.label)}</span>
        <input name="${f.name}" type="${f.type || 'text'}" value="${esc(f.value ?? '')}" ${f.min != null ? `min="${f.min}"` : ''}
          ${f.type === 'password' ? 'autocomplete="new-password"' : 'autocomplete="off"'} ${f.required === false ? '' : 'required'}></label>`).join('')}
      <div class="row-btns"><button type="submit" class="btn ${danger ? 'danger' : 'primary'}">${esc(ok)}</button>
      <button type="button" class="btn ghost" data-x>${esc(cancel)}</button></div></form>`;
    const done = (v) => { m.remove(); resolve(v); };
    m.addEventListener('click', (e) => { if (e.target === m || e.target.hasAttribute('data-x')) done(null); });
    $('form', m).addEventListener('submit', (e) => {
      e.preventDefault();
      const vals = Object.fromEntries(new FormData(e.target));
      if (fields.some((f) => f.required !== false && !String(vals[f.name] || '').trim())) return;
      done(vals);
    });
    document.body.appendChild(m);
    const first = $('input', m);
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
    if (!user) {
      let s;
      try { s = await DB.getSettings(); } catch { s = undefined; }
      if (s === null) showSetup(); else showLogin();
      return;
    }
    S.uid = user.uid;
    screen(`<div class="center-card">${logo(true)}<div class="spinner"></div></div>`, 'gate');
    const missing = setTimeout(() => {
      if (!S.me) screen(`<div class="center-card">${logo(true)}<p>החשבון הזה כבר לא פעיל.</p>
        <button class="btn primary" id="out">חזרה לכניסה</button></div>`, 'gate'), $('#out').onclick = DB.logout;
    }, 6000);
    S.subs.push(DB.watchUser(user.uid, (me) => {
      if (!me) return;
      clearTimeout(missing);
      const first = !S.me;
      S.me = me;
      if (first) startApp(); else renderAll();
    }));
  });
}

function showLogin() {
  screen(`<form class="center-card" id="f" novalidate>${logo(true)}
    <p class="tag">עושים משימות, צוברים נקודות, פותחים תיבות</p>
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
    <p>החשבון הראשון הוא של המנהל: הוא מוסיף ילדים ומשימות, ובודק משימות שבוצעו.</p>
    <label class="field"><span>שם המנהל</span><input name="name" autocomplete="username" required></label>
    <label class="field"><span>סיסמה (לפחות 6 תווים)</span><input name="pw" type="password" autocomplete="new-password" required></label>
    <label class="field"><span>שוב את הסיסמה</span><input name="pw2" type="password" autocomplete="new-password" required></label>
    <button class="btn primary big" type="submit">יצירת חשבון מנהל</button>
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
    try { await DB.setupAdmin(name, pw); } catch (er) { err.textContent = DB.friendlyError(er); busy(b, false); }
  });
}

// ---------- app shell
const KID_TABS = [['tasks', 'משימות', '📋'], ['boxes', 'תיבות', '🎁'], ['items', 'האוסף', '🎒'], ['board', 'טבלה', '🏆']];
const ADMIN_TABS = [['review', 'בדיקה', '⏱️'], ['kids', 'ילדים', '🧒'], ['atasks', 'משימות', '📋'], ['settings', 'הגדרות', '⚙️']];
const isAdmin = () => S.me && S.me.role === 'admin';

function startApp() {
  S.subs.push(DB.watchUsers((u) => { S.users = u; renderAll(); }));
  S.subs.push(DB.watchTasks((t) => { S.tasks = t; renderAll(); }));
  S.subs.push(DB.watchCompletions((c) => { S.comps = c; renderAll(); }));
  S.subs.push(DB.watchSettings((s) => { S.settings = s; renderAll(); }));
  const tabs = isAdmin() ? ADMIN_TABS : KID_TABS;
  root.className = 'shell ' + (isAdmin() ? 'admin' : 'kid');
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
  const dot = $('.tabs [data-tab="review"] .dot');
  if (dot) dot.hidden = !S.comps.some(inWindow);
}

function avatar(u, size = '') {
  return owns(u, 'dragon') ? `<img class="pet ${size}" src="${ITEMS.dragon.img}" alt="דרקון">` : '';
}
function nameTag(u) {
  return `<span class="nm ${owns(u, 'crown') ? 'crowned' : ''}">${owns(u, 'crown') ? '<b class="cr">👑</b>' : ''}${esc(u.name)}</span>`;
}

function renderTop() {
  const me = S.me;
  $('#top').innerHTML = isAdmin()
    ? `${logo()}<div class="who"><span class="role">מנהל</span> ${esc(me.name)}</div>`
    : `${logo()}<div class="who">${avatar(me, 'sm')}${nameTag(me)}</div><div class="pts" id="pts">${star}<b>${me.points}</b></div>`;
}

function goalCard() {
  const s = S.settings || {};
  const total = kids().reduce((a, k) => a + (k.earned || 0), 0) - (s.goalBase || 0);
  const target = s.goalTarget || 100;
  const pct = Math.max(0, Math.min(100, (total / target) * 100));
  const done = total >= target;
  return `<section class="card goal ${done ? 'done' : ''}">
    <div class="goal-h"><span>🎁 ${esc(s.goalTitle || 'הפרס של כולם')}</span><b dir="ltr">${star} ${Math.max(0, total)} / ${target}</b></div>
    <div class="bar"><i style="width:${pct}%"></i></div>
    <small>${done ? 'הגעתם ליעד! כל הכבוד לכולם 🎉' : 'כל נקודה של כל אחד מקרבת את כולם לפרס'}</small></section>`;
}

// ---------- KID: tasks
function activeFor(taskId) {
  return S.comps.find((c) => c.uid === S.me.id && c.taskId === taskId && inWindow(c));
}
const VIEWS = {};
const SCAFFOLD = {};
const BIND = {};

VIEWS.tasks = () => {
  const mine = S.comps.filter((c) => c.uid === S.me.id);
  const live = mine.filter(inWindow);
  const rejected = mine.filter((c) => c.status === 'rejected' && Date.now() - c.atMs < 24 * 3600e3);
  let h = goalCard();
  if (live.length || rejected.length) {
    h += `<section class="card"><h3>המשימות שלי</h3>${live.map((c) => `
      <div class="live"><div class="timer" data-until="${c.atMs + REVIEW_MS}">${fmtTimer(c.atMs + REVIEW_MS - Date.now())}</div>
      <div><b>${esc(c.title)}</b><small>קיבלת ${c.points} נקודות! המנהל יכול לבדוק עד שהטיימר נגמר</small></div></div>`).join('')}
      ${rejected.map((c) => `<div class="live no"><div class="timer">✗</div><div><b>${esc(c.title)}</b><small>המנהל סימן שהמשימה לא בוצעה, ו-${c.points} הנקודות ירדו</small></div></div>`).join('')}</section>`;
  }
  if (!S.tasks.length) return h + `<section class="card empty">עוד אין משימות. המנהל יוסיף אותן בקרוב.</section>`;
  for (const lv of LEVEL_ORDER) {
    const list = S.tasks.filter((t) => t.level === lv);
    if (!list.length) continue;
    h += `<section class="card"><h3>${LEVELS[lv].icon} ${LEVELS[lv].name}</h3>${list.map((t) => {
      const a = activeFor(t.id);
      return `<div class="task"><div class="t-name">${esc(t.title)}</div><span class="chip">${t.points} ${star}</span>
        ${a ? `<button class="btn small wait" disabled><span data-until="${a.atMs + REVIEW_MS}">${fmtTimer(a.atMs + REVIEW_MS - Date.now())}</span></button>`
            : `<button class="btn small go" data-done="${t.id}">סיימתי!</button>`}</div>`;
    }).join('')}</section>`;
  }
  return h;
};
BIND.tasks = (v) => v.addEventListener('click', async (e) => {
  const b = e.target.closest('[data-done]');
  if (!b) return;
  const t = S.tasks.find((x) => x.id === b.dataset.done);
  if (!t) return;
  const seenKey = `slit-done-seen-${S.me.id}`;
  let seen = false;
  try { seen = localStorage.getItem(seenKey) === '1'; } catch {}
  if (!seen) {
    const ok = await ask({ title: 'סיימת את המשימה?', text: `<b>${esc(t.title)}</b><br>מקבלים ${t.points} ⭐ עכשיו, והמנהל יכול לבדוק ב-10 הדקות הקרובות.`, ok: 'כן, סיימתי!', cancel: 'עוד לא' });
    if (!ok) return;
    try { localStorage.setItem(seenKey, '1'); } catch {}
  }
  busy(b, true);
  try {
    await DB.completeTask(S.me, t);
    flyPoints(`+${t.points}`);
  } catch (er) { toast(DB.friendlyError(er), 'bad'); busy(b, false); }
});

function flyPoints(text) {
  const f = document.createElement('div');
  f.className = 'fly';
  f.innerHTML = `${text} ⭐`;
  document.body.appendChild(f);
  setTimeout(() => f.remove(), 1400);
  const p = $('#pts');
  if (p) { p.classList.remove('pop'); void p.offsetWidth; p.classList.add('pop'); }
}

// ---------- KID: boxes
VIEWS.boxes = () => `<p class="lead">בוחרים תיבה, נוקשים עליה עד שהיא נפתחת, ומגלים מה יש בפנים!</p>
  <div class="boxes">${BOX_ORDER.map((id) => {
    const b = BOXES[id];
    const lack = b.cost - S.me.points;
    return `<button class="box-card ${lack > 0 ? 'locked' : ''}" data-box="${id}" style="--glow:${b.glow}">
      <img src="${b.img}" alt=""><b>${b.name}</b>
      <span class="chip">${b.cost} ${star}</span><small>${b.taps} נקישות</small>
      ${lack > 0 ? `<em>חסרות עוד ${lack} ⭐</em>` : ''}</button>`;
  }).join('')}</div>
  <section class="card odds"><h3>מה יכול לצאת?</h3><div class="rar">${ITEM_ORDER.map((i) => {
    const it = ITEMS[i];
    return `<span style="--c:${RARITIES[it.rarity].color}"><img src="${it.img}" alt="">${RARITIES[it.rarity].name}</span>`;
  }).join('')}</div><small>ככל שהתיבה יקרה יותר, יש יותר סיכוי לפריט נדיר.</small></section>`;
BIND.boxes = (v) => v.addEventListener('click', (e) => {
  const b = e.target.closest('[data-box]');
  if (!b) return;
  const box = BOXES[b.dataset.box];
  if (S.me.points < box.cost) return toast(`צריך ${box.cost} נקודות לתיבה הזאת`, 'bad');
  openBoxFlow(b.dataset.box);
});

function openBoxFlow(boxId) {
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
      if (S.me.points < box.cost) throw { code: 'not-enough' };
      await DB.openBox(S.me, boxId, itemId);
    } catch (er) {
      toast(er.code === 'not-enough' ? 'אין מספיק נקודות' : DB.friendlyError(er), 'bad');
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
  const again = S.me.points >= box.cost;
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
  }).join('')}</div>`;
};

// ---------- KID: board
VIEWS.board = () => {
  const list = kids().slice().sort((a, b) => (b.earned || 0) - (a.earned || 0) || a.name.localeCompare(b.name, 'he'));
  return goalCard() + `<section class="card"><h3>🏆 טבלת הנקודות</h3><ol class="board">${list.map((k, i) => `
    <li class="${k.id === S.me.id ? 'me' : ''}"><span class="rank">${i + 1}</span>${avatar(k, 'xs')}${nameTag(k)}<b>${k.earned || 0} ${star}</b></li>`).join('')}</ol>
    <small>הטבלה סופרת את כל הנקודות שצברתם, גם אלה שכבר הוצאתם על תיבות.</small></section>`;
};

// ---------- ADMIN: review
VIEWS.review = () => {
  const live = S.comps.filter(inWindow);
  const rest = S.comps.filter((c) => !inWindow(c)).slice(0, 40);
  const row = (c) => {
    let st;
    if (inWindow(c)) st = `<span class="chip warn">⏱️ <span data-until="${c.atMs + REVIEW_MS}">${fmtTimer(c.atMs + REVIEW_MS - Date.now())}</span></span>`;
    else if (c.status === 'rejected') st = '<span class="chip bad">לא אושר</span>';
    else st = '<span class="chip ok">אושר</span>';
    const act = c.status === 'pending'
      ? `<div class="row-btns tight">${inWindow(c) ? `<button class="btn small go" data-ok="${c.id}">✓ אישור</button>` : ''}<button class="btn small danger" data-no="${c.id}">✗ לא בוצע</button></div>` : '';
    return `<div class="rev"><div><b>${esc(c.name)}</b> · ${esc(c.title)} <span class="plus">+${c.points}</span><small>${ago(c.atMs)}</small></div>${st}${act}</div>`;
  };
  return `<section class="card"><h3>מחכות לבדיקה</h3>${live.length ? live.map(row).join('') : '<p class="empty">אין כרגע משימות שמחכות לבדיקה.</p>'}
    <small>הנקודות נכנסות לילד מיד. יש 10 דקות לבדוק. אחר כך המשימה נחשבת מאושרת, ועדיין אפשר לסמן "לא בוצע".</small></section>
    <section class="card"><h3>היסטוריה</h3>${rest.length ? rest.map(row).join('') : '<p class="empty">עוד אין משימות.</p>'}</section>`;
};
BIND.review = (v) => v.addEventListener('click', async (e) => {
  const ok = e.target.closest('[data-ok]');
  const no = e.target.closest('[data-no]');
  const id = (ok || no)?.dataset.ok || (ok || no)?.dataset.no;
  if (!id) return;
  const c = S.comps.find((x) => x.id === id);
  if (!c) return;
  if (no) {
    const y = await ask({ title: 'המשימה לא בוצעה?', text: `${esc(c.name)} · ${esc(c.title)}<br>${c.points} הנקודות ירדו ל${esc(c.name)}.`, ok: 'כן, להוריד', danger: true });
    if (!y) return;
  }
  const b = ok || no;
  busy(b, true);
  try {
    if (ok) await DB.approveCompletion(c); else await DB.rejectCompletion(c);
    toast(ok ? 'אושר' : 'סומן כלא בוצע');
  } catch (er) { toast(DB.friendlyError(er), 'bad'); busy(b, false); }
});

// ---------- ADMIN: kids
SCAFFOLD.kids = () => `<section class="card"><h3>➕ הוספת ילד</h3>
  <form id="addKid" class="inline" novalidate><input name="name" placeholder="שם" autocomplete="off" required>
  <input name="pw" type="password" placeholder="סיסמה (6 תווים לפחות)" autocomplete="new-password" required>
  <button class="btn primary">הוספה</button></form>
  <small>הילד נכנס עם השם והסיסמה האלה.</small></section><div data-region="main"></div>`;
VIEWS.kids = () => {
  const list = kids().slice().sort((a, b) => (b.earned || 0) - (a.earned || 0));
  if (!list.length) return `<section class="card empty">עוד אין ילדים. מוסיפים אותם בטופס למעלה.</section>`;
  return goalCard() + `<section class="card"><h3>הילדים (${list.length})</h3>${list.map((k) => {
    const n = Object.values(k.items || {}).reduce((a, b) => a + b, 0);
    return `<div class="kid"><div>${avatar(k, 'xs')}${nameTag(k)}<small>${k.earned || 0} נקודות נצברו · ${k.points} ביתרה · ${n} פריטים</small></div>
      <div class="row-btns tight"><button class="btn small ghost" data-adj="${k.id}">± נקודות</button>
      <button class="btn small ghost" data-pw="${k.id}">סיסמה חדשה</button>
      <button class="btn small danger ghost" data-rm="${k.id}">הסרה</button></div></div>`;
  }).join('')}</section>`;
};
BIND.kids = (v) => {
  $('#addKid', v).addEventListener('submit', async (e) => {
    e.preventDefault();
    const { name, pw } = Object.fromEntries(new FormData(e.target));
    if (!name.trim() || !pw) return toast('צריך שם וסיסמה', 'bad');
    const b = $('button', e.target);
    busy(b, true);
    try { await DB.createKid(name, pw, S.users); e.target.reset(); toast(`${DB.normName(name)} נוסף 🎉`); }
    catch (er) { toast(DB.friendlyError(er), 'bad'); }
    busy(b, false);
  });
  v.addEventListener('click', async (e) => {
    const t = e.target.closest('[data-adj],[data-pw],[data-rm]');
    if (!t) return;
    const k = S.users.find((u) => u.id === (t.dataset.adj || t.dataset.pw || t.dataset.rm));
    if (!k) return;
    try {
      if (t.dataset.adj) {
        const r = await ask({ title: `תיקון נקודות ל${k.name}`, text: 'מספר חיובי מוסיף, שלילי מוריד (למשל ‎-5).', fields: [{ name: 'd', label: 'כמה נקודות', type: 'number' }], ok: 'עדכון' });
        const d = r && parseInt(r.d, 10);
        if (!d) return;
        await DB.adjustPoints(k.id, d);
        toast('עודכן');
      } else if (t.dataset.pw) {
        const r = await ask({ title: `סיסמה חדשה ל${k.name}`, text: 'הנקודות והפריטים נשמרים.', fields: [{ name: 'pw', label: 'סיסמה חדשה (6 תווים לפחות)', type: 'password' }], ok: 'שמירה' });
        if (!r) return;
        await DB.resetKidPassword(k, r.pw);
        toast('הסיסמה עודכנה');
      } else {
        const r = await ask({ title: `להסיר את ${k.name}?`, text: 'הנקודות והפריטים יימחקו.', ok: 'הסרה', danger: true });
        if (!r) return;
        await DB.removeKid(k.id);
        toast('הוסר');
      }
    } catch (er) { toast(DB.friendlyError(er), 'bad'); }
  });
};

// ---------- ADMIN: tasks
SCAFFOLD.atasks = () => `<section class="card"><h3>➕ משימה חדשה</h3>
  <form id="addTask" class="stack" novalidate><input name="title" placeholder="מה צריך לעשות?" autocomplete="off" required>
  <div class="inline"><select name="level">${LEVEL_ORDER.map((l) => `<option value="${l}">${LEVELS[l].name.replace('משימות ', '')}</option>`).join('')}</select>
  <input name="points" type="number" min="1" max="100" value="${LEVELS.easy.points}" aria-label="נקודות"><span class="unit">נקודות</span>
  <button class="btn primary">הוספה</button></div></form></section><div data-region="main"></div>`;
VIEWS.atasks = () => LEVEL_ORDER.map((lv) => {
  const list = S.tasks.filter((t) => t.level === lv);
  return `<section class="card"><h3>${LEVELS[lv].icon} ${LEVELS[lv].name}</h3>${list.length ? list.map((t) => `
    <div class="task"><div class="t-name">${esc(t.title)}</div><span class="chip">${t.points} ${star}</span>
    <div class="row-btns tight"><button class="btn small ghost" data-edit="${t.id}">עריכה</button><button class="btn small danger ghost" data-del="${t.id}">מחיקה</button></div></div>`).join('')
    : '<p class="empty">אין משימות ברמה הזאת.</p>'}</section>`;
}).join('');
BIND.atasks = (v) => {
  const f = $('#addTask', v);
  f.level.onchange = () => (f.points.value = LEVELS[f.level.value].points);
  f.addEventListener('submit', async (e) => {
    e.preventDefault();
    const title = f.title.value.trim();
    const pts = parseInt(f.points.value, 10);
    if (!title) return toast('צריך לכתוב משימה', 'bad');
    if (!(pts >= 1 && pts <= 100)) return toast('נקודות: בין 1 ל-100', 'bad');
    try { await DB.addTask(title, f.level.value, pts); f.title.value = ''; toast('נוספה'); } catch (er) { toast(DB.friendlyError(er), 'bad'); }
  });
  v.addEventListener('click', async (e) => {
    const t = e.target.closest('[data-edit],[data-del]');
    if (!t) return;
    const task = S.tasks.find((x) => x.id === (t.dataset.edit || t.dataset.del));
    if (!task) return;
    try {
      if (t.dataset.edit) {
        const r = await ask({ title: 'עריכת משימה', fields: [{ name: 'title', label: 'המשימה', value: task.title }, { name: 'points', label: 'נקודות', type: 'number', value: task.points, min: 1 }], ok: 'שמירה' });
        if (!r) return;
        const pts = parseInt(r.points, 10);
        if (!(pts >= 1 && pts <= 100)) return toast('נקודות: בין 1 ל-100', 'bad');
        await DB.updateTask(task.id, { title: r.title.trim(), points: pts });
      } else {
        if (!(await ask({ title: 'למחוק את המשימה?', text: esc(task.title), ok: 'מחיקה', danger: true }))) return;
        await DB.deleteTask(task.id);
      }
    } catch (er) { toast(DB.friendlyError(er), 'bad'); }
  });
};

// ---------- ADMIN: settings
SCAFFOLD.settings = () => {
  const s = S.settings || {};
  return `<div data-region="main"></div><section class="card"><h3>🎁 הפרס של כולם</h3>
  <form id="goal" class="stack" novalidate><label class="field"><span>מה הפרס?</span><input name="title" value="${esc(s.goalTitle || '')}"></label>
  <label class="field"><span>כמה נקודות צריך כל הכיתה ביחד</span><input name="target" type="number" min="10" value="${s.goalTarget || 100}"></label>
  <div class="row-btns"><button class="btn primary">שמירה</button><button type="button" class="btn ghost" id="newGoal">מתחילים יעד חדש מאפס</button></div></form></section>
  <section class="card"><h3>החשבון שלי</h3><div class="row-btns"><button class="btn ghost" id="myPw">שינוי סיסמה</button><button class="btn danger ghost" id="out">יציאה</button></div></section>
  <section class="card"><h3>לשתף עם הילדים</h3><p class="mono">${esc(location.origin + location.pathname)}</p><small>כל ילד נכנס עם השם והסיסמה שהוספת לו.</small></section>`;
};
VIEWS.settings = () => goalCard();
BIND.settings = (v) => {
  const f = $('#goal', v);
  f.addEventListener('submit', async (e) => {
    e.preventDefault();
    const target = parseInt(f.target.value, 10);
    if (!(target >= 10)) return toast('יעד: לפחות 10 נקודות', 'bad');
    try { await DB.updateSettings({ goalTitle: f.title.value.trim() || 'הפרס של כולם', goalTarget: target }); toast('נשמר'); } catch (er) { toast(DB.friendlyError(er), 'bad'); }
  });
  $('#newGoal', v).onclick = async () => {
    if (!(await ask({ title: 'להתחיל יעד חדש?', text: 'המונה של הפרס המשותף יחזור ל-0. הנקודות של כל ילד נשארות.', ok: 'כן, מתחילים' }))) return;
    const total = kids().reduce((a, k) => a + (k.earned || 0), 0);
    try { await DB.updateSettings({ goalBase: total }); toast('יעד חדש התחיל'); } catch (er) { toast(DB.friendlyError(er), 'bad'); }
  };
  $('#myPw', v).onclick = async () => {
    const r = await ask({ title: 'סיסמה חדשה', fields: [{ name: 'pw', label: 'סיסמה חדשה (6 תווים לפחות)', type: 'password' }], ok: 'שמירה' });
    if (!r) return;
    try { await DB.changeMyPassword(r.pw); toast('הסיסמה עודכנה'); }
    catch (er) { toast(er.code && er.code.includes('recent-login') ? 'צריך לצאת ולהיכנס שוב, ואז לנסות' : DB.friendlyError(er), 'bad'); }
  };
  $('#out', v).onclick = DB.logout;
};

// kids log out from a small button at the bottom of the collection tab
VIEWS.items = ((orig) => () => orig() + `<div class="foot"><button class="btn ghost light small" id="kidOut">יציאה</button></div>`)(VIEWS.items);
document.addEventListener('click', (e) => { if (e.target.id === 'kidOut') DB.logout(); });

// ---------- timers
setInterval(() => {
  let expired = false;
  $$('[data-until]').forEach((el) => {
    const left = +el.dataset.until - Date.now();
    el.textContent = fmtTimer(left);
    if (left <= 0) expired = true;
  });
  if (expired && !$('.modal')) renderAll();
}, 1000);
