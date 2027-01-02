import { auth, signInWithEmailAndPassword, getExistingProfile, signOut, signInWithPopup } from './firebase.js';
import { friendly } from './errors.js';

const form = document.querySelector('#admin-login'), error = document.querySelector('#admin-error');
form.addEventListener('submit', async ev => {
  ev.preventDefault();
  const button = form.querySelector('button');
  button.disabled = true; error.textContent = '';
  try {
    await signInWithEmailAndPassword(auth, form.email.value.trim(), form.password.value);
    if ((await getExistingProfile())?.role !== 'admin') {
      await signOut({ scope: 'local' });
      throw new Error('This sign-in is for admins only.');
    }
    location.replace('admin.html');
  } catch (err) { error.textContent = friendly(err); button.disabled = false; }
});
if (new URLSearchParams(location.search).has('denied')) error.textContent = 'This sign-in is for admins only.';
document.querySelector('#admin-google').addEventListener('click', async () => {
  try { await signInWithPopup({ admin: true }); }
  catch (err) { error.textContent = friendly(err); }
});
