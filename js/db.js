// Data layer: Firebase Auth + Firestore.
import { initializeApp } from 'https://www.gstatic.com/firebasejs/13.5.1/firebase-app.js';
import {
  getAuth, connectAuthEmulator, signInWithEmailAndPassword, createUserWithEmailAndPassword,
  signOut, onAuthStateChanged, updatePassword,
} from 'https://www.gstatic.com/firebasejs/13.5.1/firebase-auth.js';
import {
  getFirestore, connectFirestoreEmulator, doc, getDoc, setDoc, updateDoc, deleteDoc,
  collection, onSnapshot, writeBatch, increment, serverTimestamp, query, orderBy, limit,
} from 'https://www.gstatic.com/firebasejs/13.5.1/firebase-firestore.js';
import { firebaseConfig } from './config.js?v=2';
import { DEFAULT_TASKS, LEVELS, BOXES } from './game.js?v=2';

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

// A second app instance lets the admin create a kid account without being signed out.
let side = null;
function sideAuth() {
  if (!side) {
    side = getAuth(initializeApp(cfg, 'side'));
    if (EMU) connectAuthEmulator(side, 'http://127.0.0.1:9099', { disableWarnings: true });
  }
  return side;
}

// ---- names -> login accounts
// Firebase logs in with an email, kids only know their name. Each account gets a random
// address, and logins/{sha256(name)} points to it. That way the admin can give a kid a
// new password (a new account under the same name) without any server code.
export const normName = (n) => n.trim().replace(/\s+/g, ' ');
const nameKey = (n) => normName(n).toLowerCase();
const randomEmail = () => 'u-' + crypto.randomUUID().replace(/-/g, '').slice(0, 20) + '@slit.example.com';
async function loginId(n) {
  const h = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('slit:' + nameKey(n)));
  return Array.from(new Uint8Array(h)).map((b) => b.toString(16).padStart(2, '0')).join('');
}
const loginRef = async (n) => doc(db, 'logins', await loginId(n));

export function friendlyError(e) {
  const c = (e && e.code) || '';
  if (c.includes('invalid-credential') || c.includes('wrong-password') || c.includes('user-not-found') || c.includes('invalid-email'))
    return 'השם או הסיסמה לא נכונים';
  if (c.includes('too-many-requests')) return 'יותר מדי ניסיונות. כדאי לחכות דקה ולנסות שוב';
  if (c.includes('email-already-in-use')) return 'כבר יש משתמש בשם הזה';
  if (c.includes('weak-password')) return 'הסיסמה צריכה לפחות 6 תווים';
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

// ---- settings
const settingsRef = () => doc(db, 'meta', 'settings');
export async function getSettings() {
  const s = await getDoc(settingsRef());
  return s.exists() ? s.data() : null;
}
export const watchSettings = (cb) => onSnapshot(settingsRef(), (s) => cb(s.exists() ? s.data() : null));
export const updateSettings = (data) => updateDoc(settingsRef(), data);

export async function setupAdmin(name, pw) {
  const email = randomEmail();
  const cred = await createUserWithEmailAndPassword(auth, email, pw);
  const uid = cred.user.uid;
  const b = writeBatch(db);
  b.set(await loginRef(name), { email });
  b.set(settingsRef(), { adminUid: uid, goalTitle: 'הפרס של כולם', goalTarget: 100, goalBase: 0, createdAt: serverTimestamp() });
  b.set(doc(db, 'users', uid), newUser(name, 'admin'));
  await b.commit();
  const t = writeBatch(db);
  DEFAULT_TASKS.forEach((task, i) =>
    t.set(doc(collection(db, 'tasks')), { title: task.title, level: task.level, points: LEVELS[task.level].points, order: i }));
  await t.commit();
}

function newUser(name, role) {
  return { name: normName(name), nameKey: nameKey(name), role, points: 0, earned: 0, items: {}, createdAt: serverTimestamp() };
}

// ---- users
export const watchUser = (uid, cb) => onSnapshot(doc(db, 'users', uid), (s) => cb(s.exists() ? { id: s.id, ...s.data() } : null));
export const watchUsers = (cb) => onSnapshot(collection(db, 'users'), (qs) => cb(qs.docs.map((d) => ({ id: d.id, ...d.data() }))));

// Makes a new login account for a name and returns its uid (the admin stays signed in).
async function newAccount(name, pw) {
  const a = sideAuth();
  const email = randomEmail();
  const cred = await createUserWithEmailAndPassword(a, email, pw);
  await signOut(a);
  return { uid: cred.user.uid, email };
}

export async function createKid(name, pw, allUsers) {
  if (allUsers.some((u) => u.nameKey === nameKey(name))) throw { code: 'auth/email-already-in-use' };
  if (pw.length < 6) throw { code: 'auth/weak-password' };
  const { uid, email } = await newAccount(name, pw);
  const b = writeBatch(db);
  b.set(doc(db, 'users', uid), newUser(name, 'kid'));
  b.set(await loginRef(name), { email });
  await b.commit();
}

// New password = new account under the same name; points and items move over.
export async function resetKidPassword(kid, pw) {
  if (pw.length < 6) throw { code: 'auth/weak-password' };
  const { uid, email } = await newAccount(kid.name, pw);
  const { id, ...data } = kid;
  const b = writeBatch(db);
  b.set(doc(db, 'users', uid), { ...data, role: 'kid' });
  b.delete(doc(db, 'users', id));
  b.set(await loginRef(kid.name), { email });
  await b.commit();
}

export const removeKid = (uid) => deleteDoc(doc(db, 'users', uid));
export const adjustPoints = (uid, delta) =>
  updateDoc(doc(db, 'users', uid), { points: increment(delta), earned: increment(delta) });

// ---- tasks
export const watchTasks = (cb) =>
  onSnapshot(query(collection(db, 'tasks'), orderBy('order')), (qs) => cb(qs.docs.map((d) => ({ id: d.id, ...d.data() }))));
export const addTask = (title, level, points) =>
  setDoc(doc(collection(db, 'tasks')), { title, level, points, order: Date.now() });
export const updateTask = (id, data) => updateDoc(doc(db, 'tasks', id), data);
export const deleteTask = (id) => deleteDoc(doc(db, 'tasks', id));

// ---- completions ("סיימתי משימה": points now, 10 minutes for the admin to check)
export const watchCompletions = (cb) =>
  onSnapshot(query(collection(db, 'completions'), orderBy('at', 'desc'), limit(80)), (qs) =>
    cb(qs.docs.map((d) => {
      const x = d.data({ serverTimestamps: 'estimate' });
      return { id: d.id, ...x, atMs: x.at ? x.at.toMillis() : Date.now() };
    })));

export async function completeTask(me, task) {
  const b = writeBatch(db);
  b.set(doc(collection(db, 'completions')), {
    uid: me.id, name: me.name, taskId: task.id, title: task.title, points: task.points,
    status: 'pending', at: serverTimestamp(),
  });
  b.update(doc(db, 'users', me.id), { points: increment(task.points), earned: increment(task.points) });
  await b.commit();
}
export const approveCompletion = (c) => updateDoc(doc(db, 'completions', c.id), { status: 'approved' });
export async function rejectCompletion(c) {
  const b = writeBatch(db);
  b.update(doc(db, 'completions', c.id), { status: 'rejected' });
  b.update(doc(db, 'users', c.uid), { points: increment(-c.points), earned: increment(-c.points) });
  await b.commit();
}

// ---- boxes
export async function openBox(me, boxId, itemId) {
  const b = writeBatch(db);
  b.update(doc(db, 'users', me.id), { points: increment(-BOXES[boxId].cost), ['items.' + itemId]: increment(1) });
  b.set(doc(collection(db, 'openings')), { uid: me.id, name: me.name, box: boxId, item: itemId, at: serverTimestamp() });
  await b.commit();
}
