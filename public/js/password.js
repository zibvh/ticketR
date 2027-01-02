import { auth, onAuthStateChanged, hasPassword, changePassword } from './firebase.js';

const form = document.querySelector('#password-form');
const message = form.querySelector('#password-message');
const value = id => form.querySelector(id).value;

// Google accounts have no ticketR password, so the form stays hidden for them.
onAuthStateChanged(auth, user => form.classList.toggle('hidden', !hasPassword(user)));

form.addEventListener('submit', async event => {
  event.preventDefault();
  if (value('#new-password') !== value('#repeat-password')) { message.textContent = 'The new passwords don’t match.'; return; }
  const button = form.querySelector('button');
  button.disabled = true; message.textContent = 'Saving…';
  try {
    await changePassword(value('#current-password'), value('#new-password'));
    form.reset(); message.textContent = 'Password changed.';
  } catch (error) { message.textContent = error.message; }
  button.disabled = false;
});
