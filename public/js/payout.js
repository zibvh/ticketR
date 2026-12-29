import { auth, onAuthStateChanged, apiRequest } from './firebase.js';

const $ = s => document.querySelector(s);
const el = (tag, text) => { const n = document.createElement(tag); n.textContent = text; return n; };
const input = $('#account-number'), status = $('#payout-status'), matches = $('#payout-matches'), select = $('#bank-select'), confirmButton = $('#payout-confirm');
let found = [], latest = 0;

function showSaved(p) {
  const box = $('#payout-saved');
  box.replaceChildren(el('strong', p.accountName), el('span', p.bankName), el('span', p.accountNumber));
  box.classList.remove('hidden');
}
function reset() { found = []; matches.replaceChildren(); status.textContent = ''; confirmButton.classList.add('hidden'); }

async function lookup() {
  const mine = ++latest; reset();
  if (input.value.length !== 10) return;
  status.textContent = 'Checking banks…';
  try {
    const data = await apiRequest('bank-lookup', { accountNumber: input.value, bankCode: select.value || undefined });
    if (mine !== latest) return; // the number or bank changed while we were waiting
    found = data.matches;
    if (!found.length) { status.textContent = select.value ? 'No account with that number at this bank.' : 'No match found. Choose your bank below.'; return; }
    status.textContent = 'Confirm your account:';
    found.forEach((m, i) => {
      const label = document.createElement('label'), radio = document.createElement('input'), text = document.createElement('span');
      label.className = 'payout-match'; radio.type = 'radio'; radio.name = 'match'; radio.value = i; radio.checked = found.length === 1;
      text.append(el('strong', m.accountName), el('small', `${m.bankName} · ${input.value}`));
      label.append(radio, text); matches.append(label);
    });
    confirmButton.classList.remove('hidden');
  } catch (err) { if (mine === latest) status.textContent = err.message; }
}

input.addEventListener('input', () => { input.value = input.value.replace(/\D/g, '').slice(0, 10); select.value = ''; lookup(); });
select.addEventListener('change', lookup);
$('#pick-bank').addEventListener('click', async () => {
  try {
    if (select.options.length === 0) {
      select.add(new Option('Select bank', ''));
      (await apiRequest('bank-list')).forEach(b => select.add(new Option(b.name, b.code)));
    }
    select.classList.remove('hidden');
  } catch (err) { status.textContent = err.message; }
});
$('#payout-form').addEventListener('submit', async ev => {
  ev.preventDefault();
  const picked = matches.querySelector('input:checked');
  if (!picked) { status.textContent = 'Tap your account first.'; return; }
  confirmButton.disabled = true;
  try {
    showSaved(await apiRequest('bank-save', { accountNumber: input.value, bankCode: found[picked.value].bankCode }));
    input.value = ''; select.value = ''; reset(); status.textContent = 'Saved.';
  } catch (err) { status.textContent = err.message; }
  confirmButton.disabled = false;
});

let started = false;
onAuthStateChanged(auth, async user => {
  if (started || !user) return;
  started = true;
  const profile = await apiRequest('profile').catch(() => null);
  if (profile?.role !== 'organizer') { location.replace('dashboard.html'); return; }
  if (profile.payout) showSaved(profile.payout);
  $('#payout').classList.remove('hidden');
});
