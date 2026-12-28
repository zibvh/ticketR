import { auth, db, configured, onAuthStateChanged, signOut, collection, doc, getDoc, getDocs, query, where, orderBy, limit, updateDoc, deleteDoc, ensureProfile, getCurrentProfile, completeOnboarding, createEventRecord, registerFreeTicket, ref, uploadBytes, getDownloadURL, storage } from './firebase.js';

const $ = (s, root = document) => root.querySelector(s);
const $$ = (s, root = document) => [...root.querySelectorAll(s)];
let authUnsubscribe;
const authReady = new Promise(resolve => { authUnsubscribe = onAuthStateChanged(auth, user => { authUnsubscribe?.(); resolve(user); }); });
const money = n => new Intl.NumberFormat('en-NG', { style: 'currency', currency: 'NGN', maximumFractionDigits: 0 }).format(Number(n || 0));
const dateLabel = value => { if (!value) return 'Date to be announced'; const d = new Date(`${value}T00:00:00`); return d.toLocaleDateString('en-NG', { day: 'numeric', month: 'short', year: 'numeric' }); };
const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
const toast = (message, type = 'info') => { let el = $('#toast'); if (!el) { el = document.createElement('div'); el.id = 'toast'; el.className = 'toast'; document.body.append(el); } el.textContent = message; el.dataset.type = type; el.classList.add('show'); clearTimeout(window.__toastTimer); window.__toastTimer = setTimeout(() => el.classList.remove('show'), 3600); };
const requireFirebase = () => { if (!configured) { toast('Add your Supabase project URL and anon key in js/config.js first.', 'error'); return false; } return true; };
const eventCard = (id, e) => `<a class="event-card" href="event.html?id=${encodeURIComponent(id)}"><div class="event-card-image" style="${e.posterUrl ? `background-image:url('${escapeHtml(e.posterUrl)}')` : ''}"><span>${escapeHtml(e.category || 'EVENT')}</span></div><div class="event-card-body"><p class="muted small">${dateLabel(e.date)} · ${escapeHtml(e.city || 'Nigeria')}</p><h3>${escapeHtml(e.title)}</h3><p class="muted">${escapeHtml(e.venue || 'Venue to be announced')}</p><div class="event-card-bottom"><strong>${e.ticketTypes?.length ? (Math.min(...e.ticketTypes.map(t => Number(t.price || 0))) === 0 ? 'Free' : `From ${money(Math.min(...e.ticketTypes.map(t => Number(t.price || 0))))}`) : 'Tickets available'}</strong><span>View event ↗</span></div></div></a>`;

async function loadEvents() {
  const grid = $('#events-grid'); if (!grid || !requireFirebase()) return;
  grid.innerHTML = '<p class="muted">Loading events…</p>';
  try {
    const q = query(collection(db, 'events'), where('status', '==', 'published'), orderBy('date', 'asc'), limit(60));
    const snap = await getDocs(q);
    const items = snap.docs.map(d => ({ id: d.id, ...d.data() }));
    window.__events = items;
    renderEventGrid(items);
  } catch (err) { console.error(err); grid.innerHTML = `<div class="empty-state"><h3>Couldn't load events</h3><p>${escapeHtml(err.message)}</p><p>Check your Supabase Auth configuration and Netlify environment variables.</p></div>`; }
}
function renderEventGrid(items) {
  const grid = $('#events-grid'); if (!grid) return;
  grid.innerHTML = items.length ? items.map(e => eventCard(e.id, e)).join('') : '<div class="empty-state"><h3>No events yet</h3><p>When organizers publish events, they will show up here.</p><a class="button" href="sell.html">Create the first event ↗</a></div>';
  const count = $('#event-count'); if (count) count.textContent = `${items.length} ${items.length === 1 ? 'event' : 'events'}`;
}

async function loadEventDetail() {
  const root = $('#event-detail'); if (!root || !requireFirebase()) return;
  const id = new URLSearchParams(location.search).get('id');
  if (!id) { root.innerHTML = '<div class="empty-state"><h2>Event not found</h2><a href="events.html">Browse events</a></div>'; return; }
  try {
    const snap = await getDoc(doc(db, 'events', id));
    if (!snap.exists() || snap.data().status !== 'published') throw new Error('This event is unavailable.');
    const e = snap.data();
    document.title = `${e.title} — ticketR`;
    root.innerHTML = `<div class="detail-cover" style="${e.posterUrl ? `background-image:url('${escapeHtml(e.posterUrl)}')` : ''}"></div><div class="detail-layout"><div><p class="eyebrow">${escapeHtml(e.category || 'EVENT')} · ${escapeHtml(e.city || 'NIGERIA')}</p><h1>${escapeHtml(e.title)}</h1><p class="detail-description">${escapeHtml(e.description || 'More event information coming soon.')}</p><div class="detail-facts"><div><span>DATE</span><strong>${dateLabel(e.date)}${e.time ? ` · ${escapeHtml(e.time)}` : ''}</strong></div><div><span>VENUE</span><strong>${escapeHtml(e.venue || 'To be announced')}, ${escapeHtml(e.city || '')}</strong></div><div><span>ORGANIZED BY</span><strong>${escapeHtml(e.organizerName || 'Event organizer')}</strong></div></div></div><aside class="ticket-box"><p class="eyebrow">GET YOUR TICKET</p><h2>Choose a ticket</h2><div class="ticket-options">${(e.ticketTypes || []).map(t => `<label class="ticket-option"><input type="radio" name="ticket-type" value="${escapeHtml(t.id)}" ${Number(t.price) === Math.min(...(e.ticketTypes || []).map(x => Number(x.price))) ? 'checked' : ''}><span><strong>${escapeHtml(t.name)}</strong><small>${Number(t.price) === 0 ? 'Free' : money(t.price)} · ${Math.max(0, Number(t.quantity || 0) - Number(e.ticketsSold || 0))} remaining overall</small></span></label>`).join('')}</div><button class="button button-wide" id="get-ticket">Continue</button><p class="muted tiny">Free tickets are reserved instantly. Paid tickets continue to secure checkout.</p></aside></div>`;
    $('#get-ticket')?.addEventListener('click', async () => {
      const tierId = $('input[name="ticket-type"]:checked')?.value;
      if (!tierId) return toast('Choose a ticket type.', 'error');
      if (!auth.currentUser) { sessionStorage.setItem('ticketR_return', location.href); location.href = 'login.html'; return; }
      const tier = (e.ticketTypes || []).find(t => t.id === tierId);
      const btn = $('#get-ticket'); btn.disabled = true;
      if (Number(tier?.price) > 0) {
        btn.textContent = 'Opening checkout…';
        try {
          const { apiRequest } = await import('./firebase.js');
          const result = await apiRequest('payment-initialize', { eventId: id, ticketTypeId: tierId });
          location.href = result.authorizationUrl;
        } catch (err) { toast(err.message, 'error'); btn.disabled = false; btn.textContent = 'Continue'; }
        return;
      }
      btn.textContent = 'Reserving…';
      try { const ticketId = await registerFreeTicket(id, tierId); location.href = `ticket.html?id=${ticketId}`; }
      catch (err) { toast(err.message, 'error'); btn.disabled = false; btn.textContent = 'Continue'; }
    });
  } catch (err) { root.innerHTML = `<div class="empty-state"><h2>Event unavailable</h2><p>${escapeHtml(err.message)}</p><a href="events.html">Browse events</a></div>`; }
}

async function loadDashboard() {
  const root = $('#dashboard-content'); if (!root || !requireFirebase()) return;
  const user = await authReady; if (!user) { location.href = 'login.html'; return; }
  try {
    const profile = await getCurrentProfile();
    if (!profile) { location.href='onboarding.html'; return; }
    const organizer = profile.role === 'organizer' || profile.role === 'admin';
    const q = organizer ? query(collection(db,'events'),where('organizerUid','==',user.uid),orderBy('createdAt','desc')) : query(collection(db,'tickets'),where('ownerUid','==',user.uid),orderBy('createdAt','desc'));
    const snap=await getDocs(q),records=snap.docs.map(d=>({id:d.id,...d.data()}));
    root.innerHTML = `<div class="account-layout"><aside class="account-sidebar"><p class="eyebrow">MY ACCOUNT</p><a class="account-link active" href="dashboard.html">${organizer?'Overview':'My tickets'}</a>${organizer?'<a class="account-link" href="sell.html">Create event</a><a class="account-link" href="scan.html">Check-in desk</a>':''}<a class="account-link" href="profile.html">Profile settings</a><a class="account-link" href="events.html">Browse events</a></aside><section class="account-main"><div class="dashboard-heading"><div><p class="eyebrow">${organizer?'ORGANIZER WORKSPACE':'YOUR TICKETS'}</p><h1>${organizer?'Dashboard':'My tickets'}</h1><p class="muted">Welcome back, ${escapeHtml(profile.name||user.email)}.</p></div>${organizer?'<a class="button" href="sell.html">Create event ↗</a>':'<a class="button" href="events.html">Browse events ↗</a>'}</div>${organizer?`<div class="stats-grid"><div class="stat-card"><span>PUBLISHED EVENTS</span><strong>${records.filter(e=>e.status==='published').length}</strong></div><div class="stat-card"><span>TICKETS SOLD</span><strong>${records.reduce((n,e)=>n+Number(e.ticketsSold||0),0)}</strong></div></div><div class="dashboard-list"><div class="list-heading"><h2>Your events</h2><a href="sell.html">+ New event</a></div>${records.length?records.map(e=>`<div class="dashboard-row"><a class="row-main" href="event.html?id=${encodeURIComponent(e.id)}"><strong>${escapeHtml(e.title)}</strong><small>${dateLabel(e.date)} · ${escapeHtml(e.status||'draft')}</small></a><span class="row-actions"><a href="manage-event.html?id=${encodeURIComponent(e.id)}">Edit</a><a href="event.html?id=${encodeURIComponent(e.id)}">View</a><button type="button" data-cancel-event="${escapeHtml(e.id)}">Cancel</button></span></div>`).join(''):'<p class="muted">No events yet. Create your first event to get started.</p>'}</div><div class="dashboard-list" style="margin-top:34px"><h2>Recent attendees</h2>${(await (await import('./firebase.js')).apiRequest('organizer-tickets')).map(t=>`<div class="dashboard-row"><span><strong>${escapeHtml(t.ownerName||t.ownerEmail)}</strong><small>${escapeHtml(t.eventTitle)} · ${escapeHtml(t.ticketTypeName)}</small></span><span>${t.checkedIn?'Checked in':'Not checked in'}</span></div>`).join('')||'<p class="muted">No ticket sales yet.</p>'}</div>`:`<div class="dashboard-list"><h2>Upcoming and past tickets</h2>${records.length?records.map(t=>`<a class="dashboard-row" href="ticket.html?id=${encodeURIComponent(t.id)}"><span><strong>${escapeHtml(t.eventTitle)}</strong><small>${dateLabel(t.eventDate)} · ${escapeHtml(t.ticketTypeName)}</small></span><span>${t.checkedIn?'Checked in':'View ticket ↗'}</span></a>`).join(''):'<p class="muted">You have no tickets yet. <a href="events.html">Explore events ↗</a></p>'}</div>`}</section></div>`;
    root.querySelectorAll('[data-cancel-event]').forEach(btn=>btn.addEventListener('click',async()=>{if(!confirm('Cancel this event? It will no longer appear in public listings.'))return;try{const {apiRequest}=await import('./firebase.js');await apiRequest('event-delete',{eventId:btn.dataset.cancelEvent});toast('Event cancelled.');location.reload();}catch(err){toast(err.message,'error');}}));
  } catch(err){root.innerHTML=`<div class="empty-state"><h2>Dashboard unavailable</h2><p>${escapeHtml(err.message)}</p></div>`;}
}

async function loadTicket() {
  const root = $('#ticket-content'); if (!root || !requireFirebase()) return;
  const user = await authReady;
  if (!user) { location.href = 'login.html'; return; }
  const id = new URLSearchParams(location.search).get('id');
  try {
    const snap = await getDoc(doc(db, 'tickets', id));
    if (!snap.exists() || snap.data().ownerUid !== auth.currentUser.uid) throw new Error('Ticket not found.');
    const t = snap.data();
    root.innerHTML = `<div class="digital-ticket"><div class="ticket-top"><span class="logo">ticket<span>R</span></span><span class="ticket-status">${t.checkedIn ? 'CHECKED IN' : 'VALID TICKET'}</span></div><p class="eyebrow">${escapeHtml(t.ticketTypeName)}</p><h1>${escapeHtml(t.eventTitle)}</h1><div class="ticket-meta"><div><span>DATE</span><strong>${dateLabel(t.eventDate)}</strong></div><div><span>VENUE</span><strong>${escapeHtml(t.eventVenue || 'See event details')}</strong></div><div><span>ATTENDEE</span><strong>${escapeHtml(t.ownerName || t.ownerEmail)}</strong></div></div><div class="qr-wrap"><div id="ticket-qr"></div><small>Ticket ID: ${escapeHtml(id)}</small></div><p class="muted tiny">Present this QR code at the entrance. Each ticket can only be checked in once.</p></div>`;
    if (window.QRCode) new window.QRCode($('#ticket-qr'), { text: id, width: 190, height: 190, correctLevel: window.QRCode.CorrectLevel.M });
  } catch (err) { root.innerHTML = `<div class="empty-state"><h2>Ticket unavailable</h2><p>${escapeHtml(err.message)}</p><a href="dashboard.html">Back to dashboard</a></div>`; }
}

async function handleAuth() {
  const form = $('#auth-form');
  if (!form || !requireFirebase()) return;
  const mode = form.dataset.mode;

  form.addEventListener('submit', async ev => {
    ev.preventDefault();
    const button = $('button[type="submit"]', form);
    button.disabled = true;
    button.textContent = 'Please wait…';
    const email = $('#email', form).value.trim();
    const password = $('#password', form).value;
    try {
      let user;
      if (mode === 'signup') {
        const name = $('#name', form).value.trim();
        const result = await (await import('./firebase.js')).createUserWithEmailAndPassword(auth, email, password);
        user = result.user;
        await (await import('./firebase.js')).updateProfile(user, { displayName: name });
        location.href = 'onboarding.html';
        return;
      }
      user = (await (await import('./firebase.js')).signInWithEmailAndPassword(auth, email, password)).user;
      const profileSnap = await getDoc(doc(db, 'users', user.uid));
      if (!profileSnap.exists()) {
        location.href = 'onboarding.html';
        return;
      }
      const returnTo = sessionStorage.getItem('ticketR_return');
      if (returnTo) sessionStorage.removeItem('ticketR_return');
      location.href = returnTo || 'dashboard.html';
    } catch (err) {
      toast(err.message, 'error');
      button.disabled = false;
      button.textContent = mode === 'signup' ? 'Create account' : 'Sign in';
    }
  });

  const googleButton = $('#google-signin');
  googleButton?.addEventListener('click', async () => {
    googleButton.disabled = true;
    googleButton.textContent = 'Connecting to Google…';
    try {
      const { signInWithPopup } = await import('./firebase.js');
      // Supabase OAuth navigates away to Google and returns through auth-callback.html.
      // It does not return a Firebase-style credential.user object here.
      await signInWithPopup();
    } catch (err) {
      console.error('Google sign-in failed:', err);
      let message = err.message || 'Google sign-in failed.';
      if (err.code === 'auth/unauthorized-domain') {
        message = 'Add this site URL to Supabase Authentication → URL Configuration → Redirect URLs.';
      } else if (err.code === 'auth/popup-closed-by-user') {
        message = 'Google sign-in was closed before it finished.';
      } else if (err.code === 'auth/popup-blocked') {
        message = 'Your browser blocked the Google sign-in popup. Allow popups and try again.';
      }
      toast(message, 'error');
      googleButton.disabled = false;
      googleButton.innerHTML = '<span class="google-mark" aria-hidden="true">G</span> Continue with Google';
    }
  });
}

async function handleOnboarding() {
  const form = $('#onboarding-form');
  if (!form || !requireFirebase()) return;
  const user = await authReady;
  if (!user) {
    location.href = `login.html?next=${encodeURIComponent('onboarding.html')}`;
    return;
  }

  const { getExistingProfile } = await import('./firebase.js');
  const profile = await getExistingProfile();
  if (profile) { location.href = 'dashboard.html'; return; }

  const nameField = $('#onboarding-name');
  if (nameField) nameField.value = user.displayName || profile?.name || user.email?.split('@')[0] || '';

  form.addEventListener('submit', async ev => {
    ev.preventDefault();
    const button = $('button[type="submit"]', form);
    const name = nameField.value.trim();
    const role = $('input[name="account-role"]:checked', form)?.value;
    if (!name) return toast('Enter your name to continue.', 'error');
    if (!role) return toast('Choose how you want to use ticketR.', 'error');
    button.disabled = true;
    button.textContent = 'Setting up your account…';
    try {
      const { updateProfile } = await import('./firebase.js');
      if (name !== user.displayName) await updateProfile(user, { displayName: name });
      await completeOnboarding(user, name, role);
      location.href = 'dashboard.html';
    } catch (err) {
      console.error('Onboarding failed:', err);
      toast(err.message || 'Could not finish setting up your account.', 'error');
      button.disabled = false;
      button.textContent = 'Complete setup ↗';
    }
  });
}

async function handleCreateEvent() {
  const form = $('#event-form'); if (!form || !requireFirebase()) return;
  const user = await authReady;
  if (!user) { location.href = 'login.html'; return; }
  const profile = await getCurrentProfile();
  if (profile?.role !== 'organizer' && profile?.role !== 'admin') {
    $('#organizer-gate')?.classList.remove('hidden'); form.classList.add('hidden');
    $('#become-organizer')?.addEventListener('click', () => toast('Organizer access is selected during account setup. Contact ticketR support if you need your account type corrected.', 'error'));
    return;
  }
  form.addEventListener('submit', async ev => {
    ev.preventDefault(); const btn = $('button[type="submit"]', form); btn.disabled = true; btn.textContent = 'Publishing…';
    const tiers = $$('.ticket-tier', form).map((row,i) => ({ id: `tier-${i+1}`, name: $('.tier-name', row).value.trim(), price: Number($('.tier-price', row).value), quantity: Number($('.tier-quantity', row).value) })).filter(t => t.name && t.quantity > 0);
    const capacity = tiers.reduce((n,t) => n + t.quantity, 0);
    if (!tiers.length) { toast('Add at least one ticket type.', 'error'); btn.disabled = false; btn.textContent = 'Publish event'; return; }
    try {
      const { title, category, date, time, venue, city, description } = Object.fromEntries(['title','category','date','time','venue','city','description'].map(k => [k, form.elements[k].value.trim()]));
      const result = await createEventRecord({ title, category, date, time, venue, city, description, capacity, ticketTypes: tiers }, form.elements.poster.files[0]);
      location.href = `event.html?id=${result.id}`;
    } catch (err) { toast(err.message, 'error'); btn.disabled = false; btn.textContent = 'Publish event'; }
  });
  $('#add-tier')?.addEventListener('click', () => { const list = $('#ticket-tiers'); const row = document.createElement('div'); row.className = 'ticket-tier'; row.innerHTML = '<input class="field tier-name" placeholder="Ticket name" required><input class="field tier-price" type="number" min="0" placeholder="Price (NGN)" required><input class="field tier-quantity" type="number" min="1" placeholder="Quantity" required><button type="button" class="remove-tier" aria-label="Remove ticket type">×</button>'; list.append(row); row.querySelector('.remove-tier').addEventListener('click', () => row.remove()); });
  $$('.remove-tier').forEach(b => b.addEventListener('click', () => b.closest('.ticket-tier').remove()));
}

async function loadManageEvent(){const form=$('#manage-event-form');if(!form||!requireFirebase())return;const user=await authReady;if(!user){location.href='login.html';return;}const profile=await getCurrentProfile();if(!['organizer','admin'].includes(profile?.role)){location.href='dashboard.html';return;}const id=new URLSearchParams(location.search).get('id');try{const snap=await getDoc(doc(db,'events',id));if(!snap.exists()||snap.data().organizerUid!==user.uid)throw new Error('Event not found or you do not have access.');const e=snap.data();for(const key of ['title','category','date','time','city','venue','description'])if(form.elements[key])form.elements[key].value=e[key]||'';form.addEventListener('submit',async ev=>{ev.preventDefault();const btn=$('button[type="submit"]',form);btn.disabled=true;try{const data=Object.fromEntries(['title','category','date','time','city','venue','description'].map(k=>[k,form.elements[k].value.trim()]));const {apiRequest}=await import('./firebase.js');await apiRequest('event-update',{eventId:id,data});toast('Event updated.');location.href='dashboard.html';}catch(err){toast(err.message,'error');btn.disabled=false;}});}catch(err){form.innerHTML=`<div class="empty-state"><h2>Cannot manage event</h2><p>${escapeHtml(err.message)}</p><a href="dashboard.html">Back to dashboard</a></div>`;}}

async function handleCheckin() {
  const form = $('#checkin-form'); if (!form || !requireFirebase()) return;
  const user = await authReady;
  if (!user) { location.href = 'login.html'; return; }
  form.addEventListener('submit', async ev => {
    ev.preventDefault(); const id = $('#ticket-id').value.trim(); const result = $('#checkin-result');
    try {
      const { verifyAndCheckIn } = await import('./firebase.js');
      const checked = await verifyAndCheckIn(id);
      result.innerHTML = `<p class="success-text">✓ Entry approved — ${escapeHtml(checked.attendee || 'Attendee')}</p>`;
    } catch (err) { result.innerHTML = `<p class="error-text">${escapeHtml(err.message)}</p>`; }
  });
}

function setupSearch() {
  const search = $('#event-search'); const category = $('#category-filter'); const city = $('#city-filter');
  const apply = () => { const items = window.__events || []; const term = (search?.value || '').toLowerCase(); const cat = category?.value || ''; const loc = (city?.value || '').toLowerCase(); renderEventGrid(items.filter(e => (!term || `${e.title} ${e.venue} ${e.city} ${e.description}`.toLowerCase().includes(term)) && (!cat || e.category === cat) && (!loc || (e.city || '').toLowerCase().includes(loc)))); };
  [search,category,city].filter(Boolean).forEach(el => el.addEventListener('input', apply));
}

onAuthStateChanged(auth, user => {
  $$('[data-auth="user"]').forEach(el => el.textContent = user?.displayName || user?.email || 'Account');
  $$('[data-action="logout"]').forEach(el => el.addEventListener('click', async ev => { ev.preventDefault(); await signOut(auth); location.href = '../index.html'; }));
});

if ($('#events-grid')) { loadEvents().then(setupSearch); }
if ($('#event-detail')) loadEventDetail();
if ($('#dashboard-content')) loadDashboard();
if ($('#profile-form')) loadProfile();
if ($('#ticket-content')) loadTicket();
if ($('#auth-form')) handleAuth();
if ($('#onboarding-form')) handleOnboarding();
if ($('#event-form')) handleCreateEvent();
if ($('#checkin-form')) handleCheckin();
if ($('#manage-event-form')) loadManageEvent();
if (!configured) document.addEventListener('DOMContentLoaded', () => { const n = $('#firebase-notice'); if (n) n.classList.remove('hidden'); });
