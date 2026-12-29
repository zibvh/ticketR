import { auth, onAuthStateChanged, apiRequest, signOut } from './firebase.js';

const $ = s => document.querySelector(s);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
const money = n => new Intl.NumberFormat('en-NG', { style: 'currency', currency: 'NGN', maximumFractionDigits: 0 }).format(Number(n || 0));
const day = v => v ? new Date(v).toLocaleDateString('en-NG', { day: 'numeric', month: 'short', year: 'numeric' }) : '';
const hints = { events: 'Search title, organiser or city', users: 'Search name or email', payments: 'Search reference or buyer email' };
let tab = 'events', page = 0, request = 0, timer;

const action = (label, data) => `<option ${Object.entries(data).map(([k, v]) => `data-${k}="${esc(v)}"`).join(' ')}>${label}</option>`;
const card = (title, lines, status, options = '') => `<li class="admin-row"><div><strong>${esc(title)}</strong>${lines.map(l => `<small>${esc(l)}</small>`).join('')}</div><span class="admin-state" data-status="${esc(status)}">${esc(String(status).replace('_', ' '))}</span>${options ? `<select aria-label="Actions for ${esc(title)}"><option value="">Actions</option>${options}</select>` : '<span></span>'}</li>`;

const rows = {
  events: e => card(e.title, [`${e.organizerName || 'Unknown organiser'} · ${e.city || ''}`, `${day(e.date)} · ${e.ticketsSold || 0} sold`], e.status,
    e.status === 'published' ? action('Cancel', { do: 'event', id: e.id, to: 'cancelled', name: e.title }) : action('Restore', { do: 'event', id: e.id, to: 'published', name: e.title })),
  users: u => {
    const status = u.status || 'active', who = u.email || u.name;
    const set = (label, to, danger) => action(label, { do: 'status', id: u.id, to, name: who, ...(danger ? { danger: 1 } : {}) });
    let buttons = '';
    if (u.role !== 'admin' && status !== 'removed') buttons = [
      action(u.role === 'organizer' ? 'Make attendee' : 'Make organiser', { do: 'role', id: u.id, to: u.role === 'organizer' ? 'attendee' : 'organizer', name: who }),
      status === 'suspended' ? set('Unsuspend', 'active') : status === 'active' ? set('Suspend', 'suspended') : '',
      status === 'blocked' ? set('Unblock', 'active') : set('Block', 'blocked', true),
      set('Remove', 'removed', true),
    ].join('');
    return card(u.name || 'No name', [u.email || '', `${u.role || 'attendee'} · joined ${day(u.createdAt)}`, ...(u.payout ? [`${u.payout.bankName} · ${u.payout.accountNumber} · ${u.payout.accountName}`] : [])], status, buttons);
  },
  payments: p => card(money(p.amount / 100), [p.buyerEmail || '', p.reference, `${day(p.createdAt)} · ${p.quantity || 1} ticket(s)`, ...(p.reason ? [p.reason] : [])], p.status,
    p.status === 'needs_refund' ? action('Mark refunded', { do: 'refund', id: p.reference, name: p.reference }) : ''),
};

async function loadStats() {
  const s = await apiRequest('admin-stats');
  $('#admin-stats').innerHTML = [['Ticket sales', money(s.revenue)], ['Your fees', money(s.fees)], ['Tickets issued', s.tickets], ['Checked in', s.checkedIn], ['Events', `${s.events} (${s.live} live)`], ['Users', `${s.users} (${s.organizers} organisers)`], ['Refunds due', s.refunds]]
    .map(([label, value]) => `<div class="${label === 'Refunds due' && s.refunds ? 'due' : ''}"><dt>${label}</dt><dd>${value}</dd></div>`).join('');
}

async function loadList(append = false) {
  const mine = ++request, list = $('#admin-list'), more = $('#admin-more');
  page = append ? page + 1 : 0;
  more.classList.add('hidden');
  if (!append) list.innerHTML = '<li class="admin-none">Loading…</li>';
  try {
    const data = await apiRequest('admin-list', { type: tab, page, q: $('#admin-search').value, role: $('#admin-role').value });
    if (mine !== request) return; // a newer search or tab has replaced this one
    const html = data.rows.map(rows[tab]).join('');
    if (append) list.insertAdjacentHTML('beforeend', html);
    else list.innerHTML = html || '<li class="admin-none">No results.</li>';
    more.classList.toggle('hidden', !data.more);
  } catch (err) { if (mine === request) list.innerHTML = `<li class="admin-none">${esc(err.message)}</li>`; }
}

$('#admin-list').addEventListener('change', async ev => {
  const menu = ev.target.closest('select'); if (!menu) return;
  const b = menu.selectedOptions[0];
  menu.selectedIndex = 0;
  if (!b.dataset.do) return;
  const { id, to, name } = b.dataset;
  const warning = { suspended: `Suspend ${name}? They can view their tickets but cannot buy, create or check in.`, blocked: `Block ${name}? They lose all access and their events come off sale.`, removed: `Remove ${name}? Their name and email are erased and their events come off sale. This cannot be undone.`, active: `Restore ${name}?` };
  const question = { status: warning[to],  event: `${to === 'cancelled' ? 'Cancel' : 'Restore'} "${name}"?${to === 'cancelled' ? ' Ticket holders are not refunded automatically.' : ''}`, role: `Change ${name} to ${to}?`, refund: `Have you already refunded ${name} in Paystack? This only updates the record.` }[b.dataset.do];
  if (!confirm(question)) return;
  menu.disabled = true;
  try {
    if (b.dataset.do === 'event') await apiRequest('admin-event-status', { eventId: id, status: to });
    else if (b.dataset.do === 'status') await apiRequest('admin-user-status', { userId: id, status: to });
    else if (b.dataset.do === 'role') await apiRequest('admin-user-role', { userId: id, role: to });
    else await apiRequest('admin-mark-refunded', { reference: id });
    await Promise.all([loadList(), loadStats()]);
  } catch (err) { alert(err.message); menu.disabled = false; }
});
document.querySelectorAll('.admin-tabs button').forEach(b => b.addEventListener('click', () => {
  tab = b.dataset.tab;
  document.querySelectorAll('.admin-tabs button').forEach(x => x.setAttribute('aria-pressed', x === b));
  $('#admin-search').value = ''; $('#admin-search').placeholder = hints[tab];
  $('#admin-role').value = ''; $('#admin-role').classList.toggle('hidden', tab !== 'users');
  loadList();
}));
$('#admin-search').placeholder = hints[tab];
$('#admin-search').addEventListener('input', () => { clearTimeout(timer); request++; timer = setTimeout(loadList, 300); });
$('#admin-more').addEventListener('click', () => loadList(true));

let started = false;
onAuthStateChanged(auth, async user => {
  if (started) return;
  if (!user) { location.href = 'admin-login.html'; return; }
  started = true;
  try {
    await loadStats(); // the server refuses anyone who is not an admin
    $('#admin-status').classList.add('hidden'); $('#admin-panel').classList.remove('hidden');
    loadList();
  } catch (err) {
    if (err.message === 'Admin access only.') location.replace('admin-login.html');
    else $('#admin-status').textContent = err.message;
  }
});
// onAuthStateChanged stays quiet for signed-out visitors if the session was read before we subscribed.
setTimeout(() => { if (!started && !auth.currentUser) location.href = 'admin-login.html'; }, 4000);
$('#admin-signout').addEventListener('click', async () => { await signOut({ scope: 'local' }); location.replace('admin-login.html'); });
$('#admin-role').addEventListener('change', () => loadList());
