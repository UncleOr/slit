// Data layer: Firebase Auth + Firestore.
import { initializeApp } from 'https://www.gstatic.com/firebasejs/13.5.1/firebase-app.js';
import {
  getAuth, connectAuthEmulator, signInWithEmailAndPassword, createUserWithEmailAndPassword,
  signOut, onAuthStateChanged, updatePassword,
} from 'https://www.gstatic.com/firebasejs/13.5.1/firebase-auth.js';
import {
  getFirestore, connectFirestoreEmulator, doc, getDoc, setDoc, updateDoc, deleteDoc,
  collection, onSnapshot, writeBatch, increment, serverTimestamp, query, orderBy, limit, where,
} from 'https://www.gstatic.com/firebasejs/13.5.1/firebase-firestore.js';
import { firebaseConfig } from './config.js?v=7';
import { DEFAULT_TASKS, LEVELS, BOXES, dayKey } from './game.js?v=7';

const params = new URLSearchParams(location.search);
export const EMU = ['localhost', '127.0.0.1'].includes(location.hostname) && params.has('emu');
const cfg = EMU ? { apiKey: 'demo-key', authDomain: 'localhost', projectId: 'demo-slit', appId: 'demo' } : firebaseConfig;
export const CONFIGURED = Boolean(cfg.projectId);

const app = CONFIGURED ? initializeApp(cfg) : null;
export const auth = app ? getAuth(app) : null;
const db = app ? getFirestore(app) : null;
if (EMU) {
  connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
  connectFirestoreEmulator(db, '127.0.0.1', 8080);
}

// A second app instance lets a manager create an account without being signed out.
let side = null;
function sideAuth() {
  if (!side) {
    side = getAuth(initializeApp(cfg, 'side'));
    if (EMU) connectAuthEmulator(side, 'http://127.0.0.1:9099', { disableWarnings: true });
  }
  return side;
}

// ---- names -> login accounts
// Firebase logs in with an email, people here only know their name. Each account gets a
// random address, and logins/{sha256(name)} points to it. That way a manager can give
// someone a new password (a new account under the same name) without any server code.
export const normName = (n) => n.trim().replace(/\s+/g, ' ');
const nameKey = (n) => normName(n).toLowerCase();
const randomEmail = () => 'u-' + crypto.randomUUID().replace(/-/g, '').slice(0, 20) + '@slit.example.com';
async function loginId(n) {
  const h = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('slit:' + nameKey(n)));
  return Array.from(new Uint8Array(h)).map((b) => b.toString(16).padStart(2, '0')).join('');
}
const loginRef = async (n) => doc(db, 'logins', await loginId(n));
const userRef = (id) => doc(db, 'users', id);

export function friendlyError(e) {
  const c = (e && e.code) || '';
  if (c.includes('invalid-credential') || c.includes('wrong-password') || c.includes('user-not-found') || c.includes('invalid-email'))
    return 'השם או הסיסמה לא נכונים';
  if (c.includes('too-many-requests')) return 'יותר מדי ניסיונות. כדאי לחכות דקה ולנסות שוב';
  if (c.includes('email-already-in-use')) return 'כבר יש משתמש בשם הזה';
  if (c.includes('weak-password')) return 'הסיסמה צריכה לפחות 6 תווים';
  if (c.includes('empty-name')) return 'צריך שם';
  if (c.includes('network')) return 'אין חיבור לאינטרנט';
  if (c.includes('permission-denied')) return 'אין הרשאה לפעולה הזאת';
  return 'משהו השתבש. נסו שוב';
}

// ---- auth
export const onAuth = (cb) => onAuthStateChanged(auth, cb);
export async function login(name, pw) {
  const m = await getDoc(await loginRef(name));
  if (!m.exists()) throw { code: 'auth/invalid-credential' };
  return signInWithEmailAndPassword(auth, m.data().email, pw);
}
export const logout = () => signOut(auth);
export const changeMyPassword = (pw) => updatePassword(auth.currentUser, pw);

// ---- settings (also the shared goal of kids who are not in a group)
const settingsRef = () => doc(db, 'meta', 'settings');
export async function getSettings() {
  const s = await getDoc(settingsRef());
  return s.exists() ? s.data() : null;
}
export const watchSettings = (cb) => onSnapshot(settingsRef(), (s) => cb(s.exists() ? s.data() : null));
export const updateSettings = (data) => updateDoc(settingsRef(), data);

function newUser(name, role, extra = {}) {
  const base = { name: normName(name), nameKey: nameKey(name), role, createdAt: serverTimestamp() };
  if (role === 'kid') Object.assign(base, { stars: 0, coins: 0, items: {}, parentIds: [], groupId: null });
  return { ...base, ...extra };
}

export async function setupHead(name, pw) {
  const email = randomEmail();
  const cred = await createUserWithEmailAndPassword(auth, email, pw);
  const uid = cred.user.uid;
  const b = writeBatch(db);
  b.set(await loginRef(name), { email });
  b.set(settingsRef(), { adminUid: uid, goalTitle: 'הפרס של כולם', goalTarget: 100, goalBase: 0, createdAt: serverTimestamp() });
  b.set(userRef(uid), newUser(name, 'head'));
  await b.commit();
  const t = writeBatch(db);
  DEFAULT_TASKS.forEach((task, i) =>
    t.set(doc(collection(db, 'tasks')), { title: task.title, level: task.level, points: LEVELS[task.level].points, order: i, scope: 'all', createdBy: uid }));
  await t.commit();
}

// ---- users
export const watchUser = (uid, cb) => onSnapshot(userRef(uid), (s) => cb(s.exists() ? { id: s.id, ...s.data() } : null));
export const watchUsers = (cb) => onSnapshot(collection(db, 'users'), (qs) => cb(qs.docs.map((d) => ({ id: d.id, ...d.data() }))));

// Makes a new login account and returns its uid (the manager stays signed in).
async function newAccount(pw) {
  const a = sideAuth();
  const email = randomEmail();
  const cred = await createUserWithEmailAndPassword(a, email, pw);
  await signOut(a);
  return { uid: cred.user.uid, email };
}

// role: kid | parent | teacher | head. extra: { groupId }, and for a parent { kidIds }.
export async function createUser(name, pw, role, extra, allUsers) {
  if (!normName(name)) throw { code: 'empty-name' };
  if (allUsers.some((u) => u.nameKey === nameKey(name))) throw { code: 'auth/email-already-in-use' };
  if (pw.length < 6) throw { code: 'auth/weak-password' };
  const { kidIds = [], ...fields } = extra || {};
  const { uid, email } = await newAccount(pw);
  const b = writeBatch(db);
  b.set(userRef(uid), newUser(name, role, fields));
  b.set(await loginRef(name), { email });
  for (const k of allUsers.filter((u) => kidIds.includes(u.id)))
    b.update(userRef(k.id), { parentIds: [...new Set([...(k.parentIds || []), uid])] });
  await b.commit();
}

// New password = a new account under the same name. Everything that points at the old
// id moves to the new one, so stars, coins, items and links to parents stay.
export async function resetPassword(u, pw, allUsers, tasks) {
  if (pw.length < 6) throw { code: 'auth/weak-password' };
  const { uid, email } = await newAccount(pw);
  const { id, ...data } = u;
  const b = writeBatch(db);
  b.set(userRef(uid), { ...data, prevIds: [...(data.prevIds || []), id] });
  b.delete(userRef(id));
  b.set(await loginRef(u.name), { email });
  if (u.role === 'parent')
    for (const k of allUsers.filter((x) => (x.parentIds || []).includes(id)))
      b.update(userRef(k.id), { parentIds: k.parentIds.map((p) => (p === id ? uid : p)) });
  if (u.role === 'kid')
    for (const t of tasks.filter((t) => t.kidId === id)) b.update(doc(db, 'tasks', t.id), { kidId: uid });
  await b.commit();
}

export async function removeUser(u, allUsers) {
  const b = writeBatch(db);
  if (u.role === 'parent')
    for (const k of allUsers.filter((x) => (x.parentIds || []).includes(u.id)))
      b.update(userRef(k.id), { parentIds: k.parentIds.filter((p) => p !== u.id) });
  b.delete(userRef(u.id));
  await b.commit();
}

export const updateUser = (id, data) => updateDoc(userRef(id), data);

// A bonus (or a fix) from a manager: stars and coins move together, coins never below 0.
export function adjustKid(kid, d) {
  return updateDoc(userRef(kid.id), { stars: increment(d), coins: Math.max(0, (kid.coins || 0) + d) });
}

// Data from the first version: points -> coins, earned -> stars, admin -> head.
export async function migrate(users, tasks) {
  const b = writeBatch(db);
  let n = 0;
  for (const u of users) {
    if (u.role === 'admin') { b.update(userRef(u.id), { role: 'head' }); n++; }
    if (u.role === 'kid' && u.stars === undefined) {
      b.update(userRef(u.id), { stars: u.earned || 0, coins: u.points || 0, parentIds: u.parentIds || [], groupId: u.groupId || null });
      n++;
    }
  }
  for (const t of tasks) if (!t.scope) { b.update(doc(db, 'tasks', t.id), { scope: 'all' }); n++; }
  if (n) await b.commit();
  return n;
}

// ---- groups (a class or a team; a teacher manages one)
export const watchGroups = (cb) => onSnapshot(collection(db, 'groups'), (qs) => cb(qs.docs.map((d) => ({ id: d.id, ...d.data() }))));
export const addGroup = (name) =>
  setDoc(doc(collection(db, 'groups')), { name: normName(name), goalTitle: 'הפרס של הקבוצה', goalTarget: 100, goalBase: 0, createdAt: serverTimestamp() });
export const updateGroup = (id, data) => updateDoc(doc(db, 'groups', id), data);
export const deleteGroup = (id) => deleteDoc(doc(db, 'groups', id));

// ---- tasks. scope: all (everyone) | group (groupId) | kid (kidId)
export const watchTasks = (cb) =>
  onSnapshot(query(collection(db, 'tasks'), orderBy('order')), (qs) => cb(qs.docs.map((d) => ({ id: d.id, ...d.data() }))));
export const addTask = (t, by) => setDoc(doc(collection(db, 'tasks')), { ...t, order: Date.now(), createdBy: by });
export const updateTask = (id, data) => updateDoc(doc(db, 'tasks', id), data);
export const deleteTask = (id) => deleteDoc(doc(db, 'tasks', id));

// ---- completions ("סיימתי!": stars and coins at once; a manager can cancel for 24 hours)
// credited: false marks a few completions from a short-lived version that waited for approval: they pay on approval.
const compOf = (d) => {
  const x = d.data({ serverTimestamps: 'estimate' });
  const atMs = x.at ? x.at.toMillis() : Date.now();
  return { id: d.id, ...x, atMs, okMs: x.approvedAt ? x.approvedAt.toMillis() : atMs };
};
export const watchCompletions = (cb) =>
  onSnapshot(query(collection(db, 'completions'), orderBy('at', 'desc'), limit(300)), (qs) => cb(qs.docs.map(compOf)));
export const watchMyCompletions = (uid, cb) =>
  onSnapshot(query(collection(db, 'completions'), where('uid', '==', uid)), (qs) => cb(qs.docs.map(compOf)));

export async function completeTask(me, task) {
  const day = dayKey();
  const id = `${me.id}_${task.id}_${day}`;
  const b = writeBatch(db);
  b.set(doc(db, 'completions', id), {
    uid: me.id, name: me.name, taskId: task.id, title: task.title, points: task.points,
    status: 'pending', at: serverTimestamp(), day,
  });
  b.update(userRef(me.id), { stars: increment(task.points), coins: increment(task.points), lastDone: id });
  await b.commit();
}
export const isPaid = (c) => c.credited !== false;
export async function approveCompletion(c, kid, by) {
  const b = writeBatch(db);
  if (isPaid(c)) { b.update(doc(db, 'completions', c.id), { status: 'approved', by }); return b.commit(); }
  b.update(doc(db, 'completions', c.id), { status: 'approved', by, credited: true, approvedAt: serverTimestamp() });
  if (kid) b.update(userRef(kid.id), { stars: increment(c.points), coins: increment(c.points) });
  await b.commit();
}
export async function cancelCompletion(c, kid, by) {
  const b = writeBatch(db);
  b.update(doc(db, 'completions', c.id), { status: 'cancelled', by });
  if (kid && isPaid(c)) b.update(userRef(kid.id), { stars: increment(-c.points), coins: Math.max(0, (kid.coins || 0) - c.points) });
  await b.commit();
}

// ---- boxes (paid with coins)
export async function openBox(me, boxId, itemId) {
  const b = writeBatch(db);
  b.update(userRef(me.id), { coins: increment(-BOXES[boxId].cost), ['items.' + itemId]: increment(1) });
  b.set(doc(collection(db, 'openings')), { uid: me.id, name: me.name, box: boxId, item: itemId, at: serverTimestamp() });
  await b.commit();
}
