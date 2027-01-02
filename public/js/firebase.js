import { initializeApp, getApps } from 'https://www.gstatic.com/firebasejs/11.10.0/firebase-app.js';
import {
  getAuth, onAuthStateChanged as firebaseOnAuthStateChanged,
  createUserWithEmailAndPassword as firebaseCreateUser,
  signInWithEmailAndPassword as firebaseSignIn,
  signInWithPopup as firebasePopup, GoogleAuthProvider,
  sendEmailVerification, sendPasswordResetEmail, EmailAuthProvider, reauthenticateWithCredential, updatePassword,
  signOut as firebaseSignOut, updateProfile as firebaseUpdateProfile
} from 'https://www.gstatic.com/firebasejs/11.10.0/firebase-auth.js';
import { firebaseConfig } from './config.js';
import { friendly } from './errors.js';
const app = getApps().length ? getApps()[0] : initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const configured = !!firebaseConfig.apiKey && !!firebaseConfig.projectId;
export const db = {};
// Email and password accounts count as signed in only after the link in the email is clicked.
const unverified = user => !!user && !user.emailVerified && user.providerData.every(p => p.providerId === 'password');
let busy = false;
export const onAuthStateChanged = (_auth, callback) => firebaseOnAuthStateChanged(auth, user => {
  if (!unverified(user)) return callback(user);
  if (!busy) firebaseSignOut(auth);
  callback(null);
});
// Rethrow with wording people can read, keeping the code.
async function readable(task) {
  try { return await task(); }
  catch (error) {
    console.error(error);
    if (error.code === 'auth/unverified') throw error;
    throw Object.assign(new Error(friendly(error)), { code: error.code });
  }
}
async function sendConfirmation(user) {
  try { await sendEmailVerification(user, { url: `${location.origin}/html/login.html` }); }
  catch (error) {
    if (!String(error.code).includes('continue-uri')) throw error;
    await sendEmailVerification(user); // this domain is not in Firebase's authorised list
  }
}
export async function createUserWithEmailAndPassword(_auth, email, password, name) {
  busy = true;
  try {
    return await readable(async () => {
      const { user } = await firebaseCreateUser(auth, email, password);
      if (name) await firebaseUpdateProfile(user, { displayName: name });
      let sent = true;
      try { await sendConfirmation(user); } catch (error) { console.error(error); sent = false; }
      await firebaseSignOut(auth);
      return { user, needsConfirmation: true, sent };
    });
  } finally { busy = false; }
}
export async function signInWithEmailAndPassword(_auth, email, password) {
  busy = true;
  try {
    return await readable(async () => {
      const { user } = await firebaseSignIn(auth, email, password);
      if (unverified(user)) {
        let note = 'Confirm your email first. We just sent you a new link.';
        try { await sendConfirmation(user); } catch { note = 'Confirm your email first. Check your inbox and spam for our link.'; }
        await firebaseSignOut(auth);
        throw Object.assign(new Error(note), { code: 'auth/unverified' });
      }
      return { user };
    });
  } finally { busy = false; }
}
export const resetPassword = email => readable(() => sendPasswordResetEmail(auth, email));
export const hasPassword = user => !!user?.providerData.some(p => p.providerId === 'password');
export const changePassword = (current, next) => readable(async () => {
  const user = auth.currentUser;
  try { await reauthenticateWithCredential(user, EmailAuthProvider.credential(user.email, current)); }
  catch (error) {
    if (/invalid-credential|wrong-password|invalid-login/.test(error.code)) throw new Error('Your current password is wrong.');
    throw error;
  }
  await updatePassword(user, next);
});
export async function signOut() { await firebaseSignOut(auth); }
export async function updateProfile(user, patch) { await firebaseUpdateProfile(user, patch); return user; }
export async function signInWithPopup(options = {}) {
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  const credential = await readable(() => firebasePopup(auth, provider));
  const profile = await getExistingProfile();
  if (options.admin) {
    if (profile?.role !== 'admin') { await signOut(); throw new Error('This sign-in is for admins only.'); }
    location.replace('admin.html');
  } else {
    const returnTo = sessionStorage.getItem('ticketR_return');
    if (profile && returnTo) sessionStorage.removeItem('ticketR_return');
    location.replace(profile ? (returnTo || 'dashboard.html') : 'onboarding.html');
  }
  return credential;
}
async function api(action, payload = {}) {
  const user = auth.currentUser;
  const token = user && !unverified(user) ? await user.getIdToken() : null;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 25000);
  let response;
  try {
    response = await fetch('/api', { method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify({ action, ...payload }), signal: controller.signal });
  } catch (error) {
    if (error?.name === 'AbortError') throw new Error('The request took too long. Check your connection and try again.');
    throw new Error('Could not reach ticketR. Check your connection and try again.');
  } finally {
    clearTimeout(timeout);
  }
  let result;
  try { result = await response.json(); }
  catch { throw new Error('ticketR returned an unreadable response. Please try again.'); }
  if (!response.ok && ['suspended', 'blocked', 'removed'].includes(result.code)) accountNotice(result);
  if (!response.ok) throw new Error(friendly(new Error(result.error || '')));
  return result.data;
}
function accountNotice({ code, error }) {
  if (document.querySelector('.account-notice')) return;
  const box = document.createElement('div'); box.className = 'account-notice'; box.setAttribute('role', 'alert');
  const text = document.createElement('p'); text.textContent = error;
  const button = document.createElement('button'); button.type = 'button'; button.textContent = code === 'suspended' ? 'OK' : 'Sign out';
  button.addEventListener('click', async () => { box.remove(); if (code !== 'suspended') { await signOut(); location.href = '/index.html'; } });
  box.append(text, button); document.body.append(box);
}
export const collection = (_db, name) => ({ name });
export const doc = (_db, name, id) => ({ name, id });
export const where = (field, op, value) => ({ kind: 'where', field, op, value });
export const orderBy = (field, direction = 'asc') => ({ kind: 'orderBy', field, direction });
export const limit = value => ({ kind: 'limit', value });
export const query = (col, ...clauses) => ({ name: col.name, clauses });
export async function getDoc(reference) { const item = await api('get', { collection: reference.name, id: reference.id }); return { exists: () => !!item, data: () => item }; }
export async function getDocs(q) { const items = await api('list', { collection: q.name, clauses: q.clauses || [] }); return { docs: items.map(item => ({ id: item.id, data: () => item })), empty: !items.length }; }
export async function updateDoc(reference, data) { return api('update', { collection: reference.name, id: reference.id, data }); }
export async function deleteDoc(reference) { return api('delete', { collection: reference.name, id: reference.id }); }
export async function ensureProfile(user) { return user ? api('profile') : null; }
export async function getExistingProfile() { return auth.currentUser ? api('profile') : null; }
export async function getCurrentProfile() { return auth.currentUser ? ensureProfile(auth.currentUser) : null; }
export async function completeOnboarding(user, displayName, role) { if (!user) throw new Error('Please sign in.'); return api('onboard', { name: displayName, role }); }
export async function createEventRecord(data, posterFile, bannerFile, options = {}) {
  const uploadImage = async file => {
    if (!file) return '';
    if (file.size > 8 * 1024 * 1024) throw new Error('Event images must be under 8MB each.');
    const signed = await api('cloudinary-sign', { folder: `ticketr/events/${auth.currentUser.uid}` });
    const form = new FormData(); form.append('file', file); form.append('api_key', signed.apiKey);
    form.append('timestamp', signed.timestamp); form.append('signature', signed.signature); form.append('folder', signed.folder);
    const response = await fetch(`https://api.cloudinary.com/v1_1/${signed.cloudName}/image/upload`, { method: 'POST', body: form });
    const result = await response.json(); if (!response.ok) throw new Error('That image didn’t upload. Try a JPG or PNG under 8MB.');
    return result.secure_url;
  };
  const [posterUrl, bannerUrl] = await Promise.all([uploadImage(posterFile), uploadImage(bannerFile)]);
  const event = { ...data, ...(posterUrl ? { posterUrl } : {}), ...(bannerUrl ? { bannerUrl } : {}) };
  let result;
  if (options.draft) result = await api('event-draft-save', { event, eventId: options.eventId });
  else if (options.publishDraft && options.eventId) result = await api('event-draft-publish', { eventId: options.eventId });
  else result = await api('event-create', { event });
  return { ...result, posterUrl: event.posterUrl || '', bannerUrl: event.bannerUrl || '' };
}
export async function registerFreeTicket(eventId, ticketTypeId) { return api('ticket-free', { eventId, ticketTypeId }); }
export const ref = () => ({}), uploadBytes = async () => { throw new Error('Use the signed Cloudinary upload flow.'); }, getDownloadURL = async () => '', storage = {};
export async function apiRequest(action, payload = {}) { return api(action, payload); }
export async function updateAccountProfile(data) { return api('profile-update', { data }); }
export async function verifyAndCheckIn(ticketId) { return api('ticket-checkin', { ticketId }); }
export async function turnAwayAdmin(profile) {
  if (profile?.role !== 'admin') return false;
  await signOut(); sessionStorage.removeItem('ticketR_return');
  const box = document.createElement('div'); box.className = 'word-alert';
  box.innerHTML = '<div role="alertdialog" aria-modal="true" aria-labelledby="admin-turned-away"><h2 id="admin-turned-away">really bro?☹️😏🫴</h2><button class="button" type="button">sorry daddy🥺😭🥹</button></div>';
  document.body.append(box); box.querySelector('button').addEventListener('click', () => location.replace('/index.html'));
  return true;
}
