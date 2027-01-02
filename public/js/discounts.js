import { auth, onAuthStateChanged, apiRequest } from './firebase.js';

const $ = selector => document.querySelector(selector);
const eventId = new URLSearchParams(location.search).get('id');
const message = $('#discount-message');

async function load() {
  const codes = await apiRequest('discount-list', { eventId });
  $('#discount-list').replaceChildren(...codes.map(row));
}

function row({ code, percent, expiresAt }) {
  const item = document.createElement('li'), text = document.createElement('span'), remove = document.createElement('button');
  const ends = new Date(expiresAt);
  const when = ends > new Date() ? `ends ${ends.toLocaleString('en-NG', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}` : 'expired';
  const name = document.createElement('strong'), detail = document.createElement('small');
  name.textContent = code; detail.textContent = `${percent}% off · ${when}`;
  text.append(name, detail);
  remove.type = 'button'; remove.className = 'link-button'; remove.textContent = 'Delete';
  remove.addEventListener('click', async () => {
    if (!confirm(`Delete code ${code}?`)) return;
    try { await apiRequest('discount-delete', { eventId, code }); await load(); }
    catch (error) { message.textContent = error.message; }
  });
  item.append(text, remove);
  return item;
}

$('#discount-form').addEventListener('submit', async event => {
  event.preventDefault();
  const button = event.target.querySelector('button');
  button.disabled = true; message.textContent = 'Saving…';
  try {
    const made = await apiRequest('discount-create', { eventId, code: $('#new-code').value, percent: Number($('#new-percent').value), days: Number($('#new-days').value) });
    event.target.reset(); message.textContent = `${made.code} is live.`;
    await load();
  } catch (error) { message.textContent = error.message; }
  button.disabled = false;
});

let started = false;
onAuthStateChanged(auth, async user => {
  if (!user || started || !eventId) return;
  started = true;
  // The section appears only for the event's own organiser.
  try { await load(); $('#discounts').classList.remove('hidden'); } catch (error) { console.error(error); }
});
