import { auth, db, configured, onAuthStateChanged, signOut, collection, doc, getDoc, getDocs, query, where, orderBy, limit, updateDoc, deleteDoc, ensureProfile, getCurrentProfile, completeOnboarding, createEventRecord, registerFreeTicket, ref, uploadBytes, getDownloadURL, storage } from './firebase.js';
import { friendly } from './errors.js';

const $ = (s, root = document) => root.querySelector(s);
const $$ = (s, root = document) => [...root.querySelectorAll(s)];
let authUnsubscribe;
const authReady = new Promise(resolve => { authUnsubscribe = onAuthStateChanged(auth, user => { authUnsubscribe?.(); resolve(user); }); });
const money = n => new Intl.NumberFormat('en-NG', { style: 'currency', currency: 'NGN', maximumFractionDigits: 0 }).format(Number(n || 0));
const dateLabel = value => { if (!value) return 'Date to be announced'; const d = new Date(`${value}T00:00:00`); return d.toLocaleDateString('en-NG', { day: 'numeric', month: 'short', year: 'numeric' }); };
const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
const toast = (message, type = 'info') => { let el = $('#toast'); if (!el) { el = document.createElement('div'); el.id = 'toast'; el.className = 'toast'; document.body.append(el); } el.textContent = message; el.dataset.type = type; el.classList.add('show'); clearTimeout(window.__toastTimer); window.__toastTimer = setTimeout(() => el.classList.remove('show'), 3600); };
const requireFirebase = () => { if (!configured) { toast('Firebase sign-in is not available right now. Please try again later.', 'error'); return false; } return true; };
const eventSkeleton = () => Array.from({length:6},()=>'<div class="event-card event-skeleton"><div class="event-card-image skeleton-block"></div><div class="event-card-body"><div class="skeleton-block skeleton-line"></div><div class="skeleton-block skeleton-line wide"></div><div class="skeleton-block skeleton-line short"></div></div></div>').join('');
const eventShareUrl = id => `${location.origin}/e/${encodeURIComponent(id)}`;
async function shareEvent(id,e){const url=eventShareUrl(id),title=e.title||'Event on ticketR',text=`${title}\n${e.description||''}\n${dateLabel(e.date)} · ${e.venue||''}${e.city?`, ${e.city}`:''}\nFind it on ticketR.`;try{if(navigator.share)await navigator.share({title,text,url});else{await navigator.clipboard.writeText(`${text}\n${url}`);toast('Event link and details copied.');}}catch(err){if(err.name!=='AbortError')toast('Could not share this event.','error');}}
const eventCard = (id,e,bookmarked=false,organizer=false) => `<article class="event-card"><a class="event-card-main" href="event.html?id=${encodeURIComponent(id)}"><div class="event-card-image" style="${e.posterUrl?`background-image:url('${escapeHtml(e.posterUrl)}')`:''}"><span>${escapeHtml(e.category||'EVENT')}</span></div><div class="event-card-body"><p class="muted small">${dateLabel(e.date)} · ${escapeHtml(e.city||'Nigeria')}</p><h3>${escapeHtml(e.title)}</h3><p class="muted">${escapeHtml(e.venue||'Venue to be announced')}</p><div class="event-card-bottom"><strong>${e.ticketTypes?.length?(Math.min(...e.ticketTypes.map(t=>Number(t.price||0)))===0?'Free':`From ${money(Math.min(...e.ticketTypes.map(t=>Number(t.price||0))))}`):'Tickets available'}</strong><span>View event ↗</span></div></div></a><div class="event-card-actions"><button type="button" class="event-share-button" data-share-event="${escapeHtml(id)}">Share ↗</button>${!organizer?`<button type="button" class="event-bookmark-button ${bookmarked?'is-bookmarked':''}" data-bookmark-event="${escapeHtml(id)}" aria-pressed="${bookmarked}">${bookmarked?'★ Saved':'☆ Save'}</button>`:''}</div></article>`;

async function loadEvents() {
  const grid = $('#events-grid'); if (!grid || !requireFirebase()) return;
  grid.innerHTML = eventSkeleton();
  try {
    const q = query(collection(db, 'events'), where('status', '==', 'published'), orderBy('date', 'asc'), limit(60));
    const snap = await getDocs(q);
    const items = snap.docs.map(d => ({ id: d.id, ...d.data() }));
    window.__events = items;
    const user=await authReady;let profile=null;if(user){try{profile=await getCurrentProfile();}catch{}}
    window.__bookmarks=new Set(profile?.bookmarks||[]);window.__isOrganizer=['organizer','admin'].includes(profile?.role);
    renderEventGrid(items);
  } catch (err) { console.error(err); grid.innerHTML = `<div class="empty-state"><h3>Couldn't load events</h3><p>${escapeHtml(friendly(err,'Check your connection and refresh the page.'))}</p></div>`; }
}
function renderEventGrid(items) {
  const grid = $('#events-grid'); if (!grid) return;
  grid.innerHTML = items.length ? items.map(e => eventCard(e.id,e,window.__bookmarks?.has(e.id),window.__isOrganizer)).join('') : '<div class="empty-state"><h3>No events yet</h3><p>When organizers publish events, they will show up here.</p><a class="button" href="sell.html">Create the first event ↗</a></div>';
  const count = $('#event-count'); if (count) count.textContent = `${items.length} ${items.length === 1 ? 'event' : 'events'}`;
  $$('[data-share-event]',grid).forEach(btn=>btn.addEventListener('click',ev=>{ev.preventDefault();ev.stopPropagation();const e=items.find(x=>x.id===btn.dataset.shareEvent);if(e)shareEvent(e.id,e);}));
  $$('[data-bookmark-event]',grid).forEach(btn=>btn.addEventListener('click',async ev=>{ev.preventDefault();ev.stopPropagation();if(!auth.currentUser){sessionStorage.setItem('ticketR_return',location.href);location.href='login.html';return;}try{const {apiRequest}=await import('./firebase.js');const r=await apiRequest('bookmark-toggle',{eventId:btn.dataset.bookmarkEvent});if(r.bookmarked)window.__bookmarks.add(btn.dataset.bookmarkEvent);else window.__bookmarks.delete(btn.dataset.bookmarkEvent);btn.classList.toggle('is-bookmarked',r.bookmarked);btn.textContent=r.bookmarked?'★ Saved':'☆ Save';btn.setAttribute('aria-pressed',String(r.bookmarked));}catch(err){toast(friendly(err),'error');}}));
}

async function loadEventDetail() {
  const root = $('#event-detail'); if (!root || !requireFirebase()) return;
  const id = new URLSearchParams(location.search).get('id');
  if (!id) { root.innerHTML = '<div class="empty-state"><h2>Event not found</h2><a href="events.html">Browse events</a></div>'; return; }
  root.innerHTML = `<div class="detail-skeleton skeleton-block"></div><div class="skeleton-lines"><i></i><i></i><i></i></div>`;
  try {
    const snap = await getDoc(doc(db, 'events', id));
    if (!snap.exists() || snap.data().status !== 'published') throw new Error('This event is unavailable.');
    const e = snap.data(); document.title = `${e.title} — ticketR`;
    const user = await authReady;
    let profile = null;
    if (user) { try { profile = await getCurrentProfile(); } catch {} }
    const organizer = ['organizer','admin'].includes(profile?.role);
    const isOwner = organizer && e.organizerUid === user?.uid;
    const tiers=(e.ticketTypes||[]).map(t=>{const key=String(t.id).replace(/[^a-zA-Z0-9_-]/g,'_');const sold=Number(e.ticketTypeSold?.[key]||0);return {...t,remaining:Math.max(0,Number(t.quantity||0)-sold)};});
    const coverImage=e.bannerUrl||e.posterUrl;const cover = `<div class="detail-cover" style="${coverImage ? `background-image:url('${escapeHtml(coverImage)}')` : ''}"></div>`;
    const facts = `<div class="detail-facts"><div><span>DATE</span><strong>${dateLabel(e.date)}${e.time ? ` · ${escapeHtml(e.time)}` : ''}</strong></div><div><span>VENUE</span><strong>${escapeHtml(e.venue || 'To be announced')}, ${escapeHtml(e.city || '')}</strong></div><div><span>ORGANIZED BY</span><strong>${escapeHtml(e.organizerName || 'Event organizer')}</strong></div></div>`;
    const socialActions=`<div class="event-social-actions"><button type="button" class="button button-secondary" id="share-event-detail">Share event ↗</button>${!organizer?`<button type="button" class="button button-secondary" id="bookmark-event-detail">${profile?.bookmarks?.includes(id)?'★ Saved':'☆ Save event'}</button>`:''}</div>`;
    if (isOwner) {
      root.innerHTML = `${cover}<div class="organizer-event-page"><div class="organizer-event-heading"><div><p class="eyebrow">YOUR EVENT · ORGANIZER VIEW</p><h1>${escapeHtml(e.title)}</h1><p class="detail-description">${escapeHtml(e.description || 'More event information coming soon.')}</p></div><span class="event-status-pill">${escapeHtml(e.status || 'published')}</span></div>${facts}${socialActions}<div class="organizer-event-actions"><a class="button" href="manage-event.html?id=${encodeURIComponent(id)}">Edit event details</a><a class="button button-secondary" href="dashboard.html">Back to dashboard</a><a class="button button-secondary" href="scan.html">Open check-in desk</a></div><div class="organizer-event-ticket-summary"><p class="eyebrow">TICKET INVENTORY</p><div class="organizer-tier-list">${tiers.map(t=>`<div class="organizer-tier-row"><span><strong>${escapeHtml(t.name)}</strong><small>${t.remaining} remaining</small></span><strong>${Number(t.price)===0?'Free':money(t.price)}</strong></div>`).join('')}</div><p class="muted tiny">This is your organiser view. Ticket purchasing is not available to organiser accounts.</p></div></div>`;
      $('#share-event-detail')?.addEventListener('click',()=>shareEvent(id,e));
      return;
    }
    root.innerHTML = `${cover}<div class="detail-layout"><div><p class="eyebrow">${escapeHtml(e.category || 'EVENT')} · ${escapeHtml(e.city || 'NIGERIA')}</p><h1>${escapeHtml(e.title)}</h1><p class="detail-description">${escapeHtml(e.description || 'More event information coming soon.')}</p>${facts}${socialActions}</div><aside class="ticket-box">${organizer?'<p class="eyebrow">ORGANIZER ACCOUNT</p><h2>Ticket purchases unavailable</h2><p class="muted">Organiser accounts can manage events and check in attendees, but cannot purchase tickets.</p><a class="button button-wide" href="dashboard.html">Open dashboard ↗</a>':`<p class="eyebrow">GET IN</p><h2>Choose your ticket</h2><div class="ticket-options">${tiers.map((t,i)=>`<label class="ticket-option ${t.remaining<=0?'sold-out':''}"><input type="radio" name="ticket-type" value="${escapeHtml(t.id)}" ${i===0?'checked':''} ${t.remaining<=0?'disabled':''}><span><strong>${escapeHtml(t.name)}</strong><small>${Number(t.price)===0?'Free':money(t.price)} · ${t.remaining>0?`${t.remaining} left`:'Sold out'}</small></span></label>`).join('')}</div><button class="button button-wide" id="get-ticket" ${tiers.every(t=>t.remaining<=0)?'disabled':''}>Get tickets ↗</button><p class="muted tiny">Going with people? Add each attendee and we'll send every ticket to their own email.</p>`}</aside></div>`;
    $('#share-event-detail')?.addEventListener('click',()=>shareEvent(id,e));
    $('#bookmark-event-detail')?.addEventListener('click',async btn=>{if(!auth.currentUser){sessionStorage.setItem('ticketR_return',location.href);location.href='login.html';return;}try{const {apiRequest}=await import('./firebase.js');const r=await apiRequest('bookmark-toggle',{eventId:id});btn.currentTarget.textContent=r.bookmarked?'★ Saved':'☆ Save event';}catch(err){toast(friendly(err),'error');}});
    if (organizer) return;
    const btn=$('#get-ticket');btn?.addEventListener('click',()=>{
      const tierId=$('input[name="ticket-type"]:checked')?.value;if(!tierId)return toast('Choose an available ticket type.','error');const tier=tiers.find(t=>t.id===tierId);if(!tier||tier.remaining<=0)return toast('That ticket type is sold out.','error');
      const old=$('#purchase-modal');if(old)old.remove();const modal=document.createElement('div');modal.id='purchase-modal';modal.className='purchase-overlay';modal.innerHTML=`<section class="purchase-panel"><button class="modal-close" type="button" aria-label="Close">×</button><p class="eyebrow">${escapeHtml(e.title)}</p><h2>Who's coming?</h2><p class="muted small">${escapeHtml(tier.name)} · ${Number(tier.price)===0?'Free':money(tier.price)} each · <strong>${tier.remaining} available</strong></p><div class="purchase-mode"><label><input type="radio" name="purchase-mode" value="self" checked> Buy for myself</label><label><input type="radio" name="purchase-mode" value="others"> Buy for others</label></div><div id="attendee-fields"></div><button type="button" id="add-attendee" class="button-secondary add-attendee">+ Add another person</button>${Number(tier.price)>0?'<div class="discount-box"><label>Discount code<input class="field" id="discount-code" maxlength="20" autocomplete="off" autocapitalize="characters" placeholder="Optional"></label><button type="button" class="button button-secondary" id="apply-discount">Apply</button><p class="muted tiny" id="discount-status" role="status"></p></div>':''}<div class="purchase-total"><span id="ticket-count-label">1 ticket</span><strong id="purchase-total">${money(tier.price)}</strong></div><button class="button button-wide" id="confirm-purchase">${Number(tier.price)===0?'Reserve ticket':'Continue to payment'} ↗</button><p class="muted tiny">Each attendee gets a separate ticket and a separate email.</p></section>`;document.body.append(modal);
      const fields=$('#attendee-fields',modal),add=$('#add-attendee',modal),countLabel=$('#ticket-count-label',modal),total=$('#purchase-total',modal),modeInputs=$$('input[name="purchase-mode"]',modal);
      let discount=null;const update=()=>{const n=$$('.attendee-row',fields).length;countLabel.textContent=`${n} ticket${n===1?'':'s'}`;total.textContent=money(Number(tier.price)*n*(100-(discount?.percent||0))/100);add.disabled=n>=tier.remaining;add.textContent=n>=tier.remaining?'Maximum available reached':'+ Add another person';};
      const switchMode=()=>{const others=$('input[name="purchase-mode"]:checked',modal).value==='others';if(!others){const email=user?.email||'',name=profile?.name||user?.displayName||email.split('@')[0];fields.innerHTML=user?`<div class="attendee-row self-summary"><p class="muted small">Your ticket goes to</p><strong>${escapeHtml(name)}</strong><span class="muted">${escapeHtml(email)}</span><input type="hidden" class="attendee-name" value="${escapeHtml(name)}"><input type="hidden" class="attendee-email" value="${escapeHtml(email)}"></div>`:'<p class="muted">Sign in and your ticket will use your account name and email.</p>';add.classList.add('hidden');}else{fields.innerHTML='<div class="attendee-row"><label>Attendee name<input class="field attendee-name" placeholder="e.g. Zibah" required></label><label>Attendee email<input class="field attendee-email" type="email" placeholder="name@example.com" required></label></div>';add.classList.remove('hidden');}update();};
      modeInputs.forEach(x=>x.addEventListener('change',switchMode));
      const codeInput=$('#discount-code',modal),codeStatus=$('#discount-status',modal);
      codeInput?.addEventListener('input',()=>{if(!discount)return;discount=null;codeStatus.textContent='';update();});
      $('#apply-discount',modal)?.addEventListener('click',async()=>{const code=codeInput.value.trim();if(!code)return;if(!auth.currentUser){sessionStorage.setItem('ticketR_return',location.href);location.href='login.html';return;}codeStatus.textContent='Checking…';try{const {apiRequest}=await import('./firebase.js');discount=await apiRequest('discount-check',{eventId:id,code});codeInput.value=discount.code;codeStatus.textContent=`${discount.percent}% off applied.`;}catch(err){discount=null;codeStatus.textContent=friendly(err);}update();});switchMode();add.addEventListener('click',()=>{const n=$$('.attendee-row',fields).length;if(n>=tier.remaining)return;const row=document.createElement('div');row.className='attendee-row';row.innerHTML='<label>Attendee name<input class="field attendee-name" placeholder="e.g. Zibah" required></label><label>Attendee email<input class="field attendee-email" type="email" placeholder="name@example.com" required></label><button type="button" class="remove-attendee" aria-label="Remove attendee">×</button>';row.querySelector('.remove-attendee').addEventListener('click',()=>{row.remove();update();});fields.append(row);update();});
      $('.modal-close',modal).addEventListener('click',()=>modal.remove());modal.addEventListener('click',ev=>{if(ev.target===modal)modal.remove();});
      $('#confirm-purchase',modal).addEventListener('click',async ev=>{const action=ev.currentTarget;const rows=$$('.attendee-row',fields);const attendees=rows.map(row=>({name:$('.attendee-name',row).value.trim(),email:$('.attendee-email',row).value.trim()}));if(attendees.some(x=>!x.name||!/^\S+@\S+\.\S+$/.test(x.email))){toast('Enter a name and valid email for every attendee.','error');return;}if(attendees.length>tier.remaining){toast(`Only ${tier.remaining} tickets remain.`,'error');return;}if(!auth.currentUser){sessionStorage.setItem('ticketR_return',location.href);location.href='login.html';return;}action.disabled=true;action.textContent='Getting your tickets…';try{const {apiRequest}=await import('./firebase.js');if(Number(tier.price)>0){const result=await apiRequest('payment-initialize',{eventId:id,ticketTypeId:tierId,attendees,discountCode:$('#discount-code',modal)?.value.trim()||undefined});location.href=result.authorizationUrl;}else{const result=await apiRequest('ticket-free',{eventId:id,ticketTypeId:tierId,attendees});localStorage.setItem('ticketR_issued_tickets',JSON.stringify(result.ticketAccess||result.ticketIds.map(id=>({id}))));sessionStorage.setItem('ticketR_issued_tickets',JSON.stringify(result.ticketAccess||result.ticketIds.map(id=>({id}))));toast(`${result.count} ticket${result.count===1?'':'s'} ready. Email delivery is optional.`);location.href=`ticket.html?id=${encodeURIComponent(result.ticketIds[0])}`;}}catch(err){toast(friendly(err),'error');action.disabled=false;action.textContent=Number(tier.price)===0?'Reserve ticket':'Continue to payment';}});
    });
  } catch (err) { root.innerHTML = `<div class="empty-state"><h2>Event unavailable</h2><p>${escapeHtml(friendly(err))}</p><a href="events.html">Browse events</a></div>`; }
}

async function loadDashboard() {
  const root = $('#dashboard-content'); if (!root || !requireFirebase()) return;
  root.innerHTML='<div class="skeleton-block dashboard-skeleton"></div><div class="skeleton-lines"><i></i><i></i><i></i></div>';
  const user = await authReady; if (!user) { location.href = 'login.html'; return; }
  try {
    const profile = await getCurrentProfile();
    if (!profile) { location.href='onboarding.html'; return; }
    if (profile.role === 'admin') { location.replace('admin.html'); return; }
    const organizer = profile.role === 'organizer' || profile.role === 'admin';
    const q = organizer ? query(collection(db,'events'),where('organizerUid','==',user.uid),orderBy('createdAt','desc')) : query(collection(db,'tickets'),where('ownerUid','==',user.uid),orderBy('createdAt','desc'));
    const snap=await getDocs(q),records=snap.docs.map(d=>({id:d.id,...d.data()}));
    let earnings=null;
    if(organizer){try{const {apiRequest}=await import('./firebase.js');earnings=await apiRequest('organizer-earnings');}catch(err){console.error(err);}}
    const earned=amount=>earnings?money(amount||0):'—';
    const displayName=profile.name||user.email?.split('@')[0]||'there';
    root.innerHTML = `<div class="account-layout account-layout-v2">
      <aside class="account-sidebar account-sidebar-v2">
        <p class="eyebrow">YOUR SPACE</p>
        <a class="account-link active" href="dashboard.html">${organizer?'Overview':'My tickets'}</a>
        ${organizer?'<a class="account-link" href="earnings.html">Earnings</a><a class="account-link" href="scan.html">Check-in</a>':''}
        <a class="account-link" href="profile.html">Profile</a>
      </aside>
      <section class="account-main account-main-v2">
        <section class="account-hero ${organizer?'organizer-hero':'attendee-hero'}">
          <div class="account-hero-copy">
            <p class="eyebrow">${organizer?'THE HOST STUDIO':'YOUR TICKETS. YOUR PLANS.'}</p>
            <h1>${organizer?'Make it happen.':`Good to have you back, ${escapeHtml(displayName)}.`}</h1>
            <p class="account-hero-sub">${organizer?'Your events, your crowd, your numbers. Everything you need to keep the day moving.':'Every ticket you collect lives here. Pick up where your plans left off.'}</p>
            ${organizer?'<a class="button button-primary add-event" href="sell.html">+ Add event</a>':''}
            <div class="account-session-line"><span class="account-state-dot"></span><span>Signed in as <strong>${escapeHtml(user.email||'')}</strong><i>·</i>${organizer?'Organiser':'Attendee'} account</span></div>
          </div>
          <div class="account-hero-art" aria-hidden="true">
            <span class="hero-art-stamp">${organizer?'HOST':'GO OUT'}</span>
            <span class="hero-art-ticket"><b>tR</b><i>✳</i><small>${organizer?'YOUR STAGE':'YOUR ENTRY'}</small></span>
            <span class="hero-art-orbit"></span>
          </div>
          <span class="account-hero-index">${organizer?'01 / HOST DESK':'01 / MY TICKETS'}</span>
        </section>
        ${organizer?`
          <div class="account-metric-grid">
            <div class="account-metric"><span>LIVE EVENTS</span><strong>${records.filter(e=>e.status==='published').length.toString().padStart(2,'0')}</strong><small>Published and visible</small></div>
            <div class="account-metric metric-accent"><span>TICKETS SOLD</span><strong>${records.reduce((n,e)=>n+Number(e.ticketsSold||0),0).toString().padStart(2,'0')}</strong><small>Across your events</small></div>
            <div class="account-metric metric-money"><span>YOUR EARNINGS</span><strong>${earned(earnings?.total)}</strong><small>Your share after fees</small></div>
          </div>
          <section class="account-events-section">
            <div class="account-section-heading"><div><p class="eyebrow">ON YOUR CALENDAR</p><h2>Your events<span>.</span></h2></div><span class="account-section-count">${records.length.toString().padStart(2,'0')} TOTAL</span></div>
            ${records.filter(e=>e.status==='published').length?`<div class="account-event-list">${records.filter(e=>e.status==='published').map((e,i)=>`
              <a class="account-event-row" href="manage-event.html?id=${encodeURIComponent(e.id)}">
                <span class="account-event-index">${String(i+1).padStart(2,'0')}</span>
                <span class="account-event-info"><strong>${escapeHtml(e.title)}</strong><small>${dateLabel(e.date)} <i>·</i> ${escapeHtml(e.status||'draft')}</small><span class="event-earned">Earned <b>${earned(earnings?.byEvent?.[e.id])}</b></span></span>
                <span class="account-event-open">Manage <b>↗</b></span>
              </a>`).join('')}</div>`:`<div class="account-empty-scene"><span class="empty-scene-mark">✳</span><div><h3>Your stage is waiting.</h3><p>No events have been created yet. Start with an idea and build the experience around it.</p></div><a href="sell.html">Create your first event ↗</a></div>`}
          </section>
          ${records.some(e=>e.status==='draft')?`<section class="account-events-section"><div class="account-section-heading"><div><p class="eyebrow">NOT LIVE YET</p><h2>Your drafts<span>.</span></h2></div><span class="account-section-count">${records.filter(e=>e.status==='draft').length.toString().padStart(2,'0')} DRAFTS</span></div><div class="account-event-list">${records.filter(e=>e.status==='draft').map(e=>`<a class="account-event-row" href="sell.html?draft=${encodeURIComponent(e.id)}"><span class="account-event-index">✎</span><span class="account-event-info"><strong>${escapeHtml(e.title||'Untitled event')}</strong><small>${dateLabel(e.date)} · Draft</small></span><span class="account-event-open">Continue <b>↗</b></span></a>`).join('')}</div></section>`:''}
        `:`
          <section class="account-tickets-section">
            <div class="account-section-heading"><div><p class="eyebrow">THE LINE-UP</p><h2>Upcoming &amp; past tickets<span>.</span></h2></div><span class="account-section-count">${records.length.toString().padStart(2,'0')} SAVED</span></div>
            ${records.length?`<div class="account-ticket-list">${records.map((t,i)=>`
              <a class="account-ticket-row" href="ticket.html?id=${encodeURIComponent(t.id)}">
                <span class="ticket-row-number">${String(i+1).padStart(2,'0')}</span>
                <span class="ticket-row-main"><strong>${escapeHtml(t.eventTitle||'Your event')}</strong><small>${dateLabel(t.eventDate)} <i>·</i> ${escapeHtml(t.ticketTypeName||'General admission')}</small></span>
                <span class="ticket-row-state">${t.checkedIn?'<b class="checkin-status checked">Checked in</b>':'Open ticket <b>↗</b>'}</span>
              </a>`).join('')}</div>`:`<div class="account-empty-scene attendee-empty"><span class="empty-scene-mark">✳</span><div><h3>Your next story starts somewhere.</h3><p>You haven't collected any tickets yet. There are people to meet, rooms to discover and memories waiting to happen.</p></div><a href="events.html">Find something happening ↗</a></div>`}
          </section>
          ${!organizer&&profile.bookmarks?.length?`<section class="account-events-section"><div class="account-section-heading"><div><p class="eyebrow">KEEP THESE CLOSE</p><h2>Bookmarked events<span>.</span></h2></div><span class="account-section-count">${profile.bookmarks.length.toString().padStart(2,'0')} SAVED</span></div><div class="events-grid" id="bookmarked-events-grid"><p class="muted">Loading saved events…</p></div></section>`:''}
        `}
      </section>
    </div>`;
    if(!organizer&&profile.bookmarks?.length){const grid=$('#bookmarked-events-grid');const saved=[];for(const id of profile.bookmarks.slice(-40)){try{const snap=await getDoc(doc(db,'events',id));if(snap.exists()&&snap.data().status==='published')saved.push({id,...snap.data()});}catch{}}if(grid){grid.innerHTML=saved.length?saved.map(e=>eventCard(e.id,e,true,false)).join(''):'<p class="muted">No saved events yet.</p>';$$('[data-share-event]',grid).forEach(btn=>btn.addEventListener('click',()=>{const e=saved.find(x=>x.id===btn.dataset.shareEvent);if(e)shareEvent(e.id,e);}));$$('[data-bookmark-event]',grid).forEach(btn=>btn.addEventListener('click',async()=>{try{const {apiRequest}=await import('./firebase.js');await apiRequest('bookmark-toggle',{eventId:btn.dataset.bookmarkEvent});btn.closest('.event-card')?.remove();}catch(err){toast(friendly(err),'error');}}));}}
  } catch(err){root.innerHTML=`<div class="empty-state"><h2>Dashboard unavailable</h2><p>${escapeHtml(friendly(err))}</p></div>`;}
}

async function loadTicket() {
  const root = $('#ticket-content'); if (!root || !requireFirebase()) return;
  root.innerHTML='<div class="ticket-skeleton skeleton-block"></div><div class="skeleton-lines"><i></i><i></i><i></i></div>';
  await authReady;
  const params=new URLSearchParams(location.search),id=params.get('id');
  const stored=(()=>{try{return JSON.parse(localStorage.getItem('ticketR_issued_tickets')||sessionStorage.getItem('ticketR_issued_tickets')||'[]')}catch{return []}})();
  const saved=stored.find(x=>x.id===id),accessKey=params.get('access')||saved?.accessKey||'';
  if(accessKey&&!params.get('access')){params.set('access',accessKey);history.replaceState({},'',`${location.pathname}?${params.toString()}`);}
  if(!id){root.innerHTML='<div class="empty-state"><h2>Ticket not found</h2><a href="dashboard.html">My tickets</a></div>';return;}
  try {
    const {apiRequest}=await import('./firebase.js');
    const ticketRefs=stored.length>1&&stored.some(x=>x.id===id)?stored:[{id,accessKey}];
    const records=[];
    for(const ref of ticketRefs){
      try {
        const data=await apiRequest('ticket-token',{ticketId:ref.id,accessKey:ref.accessKey|| (ref.id===id?accessKey:'')});
        records.push({ref,data});
      } catch(error) {
        if(ref.id===id) throw error;
      }
    }
    if(!records.length) throw new Error('No active tickets were found for this purchase.');
    const activeIndex=Math.max(0,records.findIndex(x=>x.ref.id===id));
    const makeUrl=ref=>`${location.origin}${location.pathname}?id=${encodeURIComponent(ref.id)}${ref.accessKey?'&access='+encodeURIComponent(ref.accessKey):''}`;
    root.innerHTML=`<div class="ticket-batch-heading"><p class="eyebrow">YOUR TICKETS</p><h1>${records.length===1?'Your ticket':`${records.length} tickets, all here.`}</h1><p class="muted">Each ticket belongs to one attendee. Scroll through the collection; nothing will automatically send you away.</p><div class="ticket-batch-actions"><button class="button" id="download-all-tickets" type="button">Download all as ZIP ↓</button><button class="button button-secondary" id="share-ticket-collection" type="button">Share collection ↗</button></div></div><div class="ticket-collection">${records.map(({ref,data},i)=>{const t=data.ticket;return `<section class="ticket-item" data-ticket-index="${i}"><div class="ticket-item-heading"><span><strong>${escapeHtml(t.ownerName||t.ownerEmail)}</strong><small>${escapeHtml(t.ownerEmail)}</small></span><span class="ticket-number">TICKET ${String(i+1).padStart(2,'0')} / ${String(records.length).padStart(2,'0')}</span></div><div class="ticket-actions"><button class="button button-small" data-download-ticket="${i}" type="button">Download image ↓</button><button class="button button-secondary button-small" data-share-ticket="${i}" type="button">Share ↗</button><a class="text-link" target="_blank" rel="noopener" href="https://wa.me/?text=${encodeURIComponent(`Your ticket for ${t.eventTitle}: ${makeUrl(ref)}`)}">WhatsApp ↗</a><a class="text-link" href="mailto:${encodeURIComponent(t.ownerEmail)}?subject=${encodeURIComponent('Your ticket for '+t.eventTitle)}&body=${encodeURIComponent('Open your ticket: '+makeUrl(ref))}">Email ↗</a></div><article class="digital-ticket" id="ticket-card-${i}"><div class="ticket-top"><span class="logo">ticket<span>R</span></span><span class="ticket-status">YOUR TICKET</span></div><p class="eyebrow">${escapeHtml(t.ticketTypeName)}</p><h2>${escapeHtml(t.eventTitle)}</h2><div class="ticket-meta"><div><span>DATE</span><strong>${dateLabel(t.eventDate)}</strong></div><div><span>VENUE</span><strong>${escapeHtml(t.eventVenue||'See event details')}</strong></div><div><span>ATTENDEE</span><strong>${escapeHtml(t.ownerName||t.ownerEmail)}</strong></div><div><span>EMAIL</span><strong>${escapeHtml(t.ownerEmail)}</strong></div></div><div class="qr-wrap"><div id="ticket-qr-${i}"></div><small>This QR code does not expire. It works once.</small><span class="entry-code-label">YOUR PERMANENT ENTRY CODE</span><strong class="live-entry-code">${escapeHtml(data.entryCode)}</strong></div><p class="muted tiny">Show this QR code or give the organiser your 12-character entry code. Do not share either: the first use checks the ticket in.</p><div class="ticket-footer">ticketR · A Creovah product</div></article></section>`;}).join('')}</div>`;
    const renderQr=(index,data)=>{
      const target=$(`#ticket-qr-${index}`); if(!target)return;
      if(target.dataset.payload===data.qrPayload)return;
      target.innerHTML='';target.dataset.payload=data.qrPayload;
      if(window.QRCode)new window.QRCode(target,{text:data.qrPayload,width:210,height:210,correctLevel:window.QRCode.CorrectLevel.M});
    };
    records.forEach((record,i)=>renderQr(i,record.data));
    const downloadPng=async index=>{
      const record=records[index],t=record.data.ticket,card=$(`#ticket-card-${index}`);
      if(!window.html2canvas)throw new Error('Image export is still loading. Try again in a moment.');
      const canvas=await window.html2canvas(card,{backgroundColor:'#171613',scale:2,useCORS:true});
      const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/png'));
      if(!blob)throw new Error('Could not create ticket image.');
      return {blob,name:`ticketR-${String(t.eventTitle).toLowerCase().replace(/[^a-z0-9]+/g,'-')}-${record.ref.id.slice(-6)}.png`};
    };
    $$('[data-download-ticket]',root).forEach(btn=>btn.addEventListener('click',async()=>{try{const {blob,name}=await downloadPng(Number(btn.dataset.downloadTicket));const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1500);}catch(err){toast(friendly(err),'error');}}));
    $$('[data-share-ticket]',root).forEach(btn=>btn.addEventListener('click',async()=>{const index=Number(btn.dataset.shareTicket),record=records[index],t=record.data.ticket,url=makeUrl(record.ref);try{if(navigator.share)await navigator.share({title:`Ticket for ${t.eventTitle}`,text:`${t.ownerName}'s ticket for ${t.eventTitle}.`,url});else{await navigator.clipboard.writeText(url);toast('Private ticket link copied.');}}catch(err){if(err.name!=='AbortError')toast('Could not open sharing options.','error');}}));
    $('#share-ticket-collection')?.addEventListener('click',async()=>{const urls=records.map(({ref,data})=>`${data.ticket.ownerName}: ${makeUrl(ref)}`).join('\n');try{await navigator.clipboard.writeText(urls);toast('All private ticket links copied. Share each with its attendee.');}catch{toast('Use the share button on each ticket.','error');}});
    $('#download-all-tickets')?.addEventListener('click',async btnEvent=>{
      const button=btnEvent.currentTarget;button.disabled=true;button.textContent='Preparing tickets…';
      try{
        if(!window.JSZip)throw new Error('ZIP export is unavailable. Download tickets individually instead.');
        const zip=new window.JSZip();
        for(let i=0;i<records.length;i++){const {blob,name}=await downloadPng(i);zip.file(name,blob);}
        const blob=await zip.generateAsync({type:'blob'}),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=`ticketR-${records.length}-tickets.zip`;a.click();setTimeout(()=>URL.revokeObjectURL(url),2000);
      }catch(err){toast(friendly(err),'error');}finally{button.disabled=false;button.textContent='Download all as ZIP ↓';}
    });
    // Re-check status so a used ticket shows as inactive, without rebuilding the page.
    const refresh=async()=>{
      for(let i=0;i<records.length;i++){
        try{const next=await apiRequest('ticket-token',{ticketId:records[i].ref.id,accessKey:records[i].ref.accessKey||(records[i].ref.id===id?accessKey:'')});records[i].data=next;renderQr(i,next);}
        catch(error){const item=$(`[data-ticket-index="${i}"]`,root);if(item){const status=item.querySelector('.ticket-status');if(status)status.textContent='INACTIVE';}}
      }
    };
    const timer=setInterval(()=>{if(!document.body.contains(root)){clearInterval(timer);return;}refresh();},25000);
    document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible'&&document.body.contains(root))refresh();});
    // Browser back/forward cache retains the ticket page; session fallback preserves its scroll if it must be rebuilt.
    const scrollKey=`ticketR_scroll:${location.pathname}${location.search}`;
    if(history.scrollRestoration)history.scrollRestoration='auto';
    const savedScroll=sessionStorage.getItem(scrollKey);
    if(savedScroll!==null){requestAnimationFrame(()=>window.scrollTo(0,Number(savedScroll)||0));sessionStorage.removeItem(scrollKey);}
    window.addEventListener('pagehide',()=>sessionStorage.setItem(scrollKey,String(window.scrollY)),{once:true});
  }catch(err){root.innerHTML=`<div class="empty-state"><h2>Ticket unavailable</h2><p>${escapeHtml(friendly(err))}</p><a href="dashboard.html">Back to my tickets</a></div>`;}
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
    if (mode === 'signup' && password !== $('#confirm-password', form).value) {
      toast('Those passwords don’t match.', 'error');
      button.disabled = false;
      button.textContent = 'Create account';
      return;
    }
    try {
      let user;
      if (mode === 'signup') {
        const name = $('#name', form).value.trim();
        const result = await (await import('./firebase.js')).createUserWithEmailAndPassword(auth, email, password, name);
        if (result.needsConfirmation) {
          form.innerHTML = result.sent
            ? `<div class="notice"><strong>Check your email.</strong><p>We sent a confirmation link to ${escapeHtml(email)}. Click it, then <a href="login.html">sign in</a>. Check spam too.</p></div>`
            : `<div class="notice"><strong>Account created.</strong><p>We couldn't send the confirmation email just now. <a href="login.html">Sign in</a> and we'll send it again.</p></div>`;
          $('#google-signin')?.remove(); $('.auth-divider')?.remove();
          return;
        }
        location.href = 'onboarding.html';
        return;
      }
      user = (await (await import('./firebase.js')).signInWithEmailAndPassword(auth, email, password)).user;
      const profile = await (await import('./firebase.js')).getExistingProfile();
      if (!profile) {
        location.href = 'onboarding.html';
        return;
      }
      if (await (await import('./firebase.js')).turnAwayAdmin(profile)) return;
      const returnTo = sessionStorage.getItem('ticketR_return');
      if (returnTo) sessionStorage.removeItem('ticketR_return');
      location.href = returnTo || 'dashboard.html';
    } catch (err) {
      toast(friendly(err), 'error');
      button.disabled = false;
      button.textContent = mode === 'signup' ? 'Create account' : 'Sign in';
    }
  });

  $('#forgot-password')?.addEventListener('click', async () => {
    const email = $('#email', form).value.trim();
    if (!email) { toast('Type your email address first.', 'error'); return; }
    try {
      const { resetPassword } = await import('./firebase.js');
      await resetPassword(email);
      toast('If that email has an account, a reset link is on its way.');
    } catch (err) { toast(friendly(err), 'error'); }
  });

  const googleButton = $('#google-signin');
  googleButton?.addEventListener('click', async () => {
    googleButton.disabled = true;
    googleButton.textContent = 'Connecting to Google…';
    try {
      const { signInWithPopup } = await import('./firebase.js');
      // Firebase opens Google sign-in and returns the user to ticketR.
      await signInWithPopup();
    } catch (err) {
      console.error('Google sign-in failed:', err);
      const message = friendly(err, 'Google sign-in didn’t work. Please try again.');
      toast(message, 'error');
      googleButton.disabled = false;
      googleButton.innerHTML = '<img class="google-mark" src="https://www.gstatic.com/firebasejs/ui/2.0.0/images/auth/google.svg" alt="" width="20" height="20"> Continue with Google';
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
  if (profile?.setupComplete === true) { location.href = 'dashboard.html'; return; }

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
      location.href = role === 'organizer' ? 'earnings.html?onboarding=1' : 'dashboard.html';
    } catch (err) {
      console.error('Onboarding failed:', err);
      toast(friendly(err, 'Could not finish setting up your account.'), 'error');
      button.disabled = false;
      button.textContent = 'Complete setup ↗';
    }
  });
}

async function loadProfile() {
  const form = $('#profile-form');
  if (!form || !requireFirebase()) return;
  const user = await authReady;
  if (!user) { location.href = `login.html?next=${encodeURIComponent('profile.html')}`; return; }
  const nameField = $('#profile-name', form);
  const emailField = $('#profile-email', form);
  const roleField = $('#profile-role', form);
  const message = $('#profile-message', form);
  const button = $('button[type="submit"]', form);
  try {
    const { getExistingProfile } = await import('./firebase.js');
    const profile = await getExistingProfile();
    if (!profile || !profile.setupComplete) { location.href = 'onboarding.html'; return; }
    nameField.value = profile.name || user.displayName || '';
    emailField.value = profile.email || user.email || '';
    roleField.value = profile.role === 'organizer' || profile.role === 'admin' ? 'Organizer' : 'Attendee';
    form.addEventListener('submit', async ev => {
      ev.preventDefault();
      const name = nameField.value.trim();
      if (!name) { message.textContent = 'Please enter your name.'; return; }
      button.disabled = true; button.textContent = 'Saving…'; message.textContent = '';
      try {
        const { updateAccountProfile, updateProfile } = await import('./firebase.js');
        await updateAccountProfile({name});
        await updateProfile(user, {displayName:name});
        message.textContent = 'Your profile has been updated.';
        toast('Profile saved.');
        const navName = $('.account-identity strong');
        if (navName) navName.textContent = name;
      } catch (err) {
        message.textContent = friendly(err, 'Could not save your profile.');
        toast(message.textContent, 'error');
      } finally { button.disabled = false; button.textContent = 'Save changes ↗'; }
    });
  } catch (err) { message.textContent = friendly(err, 'Could not load your profile.'); }
}

async function handleCreateEvent() {
  const form=$('#event-form');if(!form||!requireFirebase())return;const user=await authReady;if(!user){location.href='login.html';return;}
  const profile=await getCurrentProfile();if(!['organizer','admin'].includes(profile?.role)){$('#organizer-gate')?.classList.remove('hidden');form.classList.add('hidden');return;}
  let draftId=new URLSearchParams(location.search).get('draft')||'';
  if(draftId){try{const snap=await getDoc(doc(db,'events',draftId));if(!snap.exists()||snap.data().organizerUid!==user.uid||snap.data().status!=='draft')throw new Error('Draft not found.');const e=snap.data();for(const k of ['title','category','date','time','city','venue','description'])if(form.elements[k])form.elements[k].value=e[k]||'';form.elements.posterUrl.value=e.posterUrl||'';form.elements.bannerUrl.value=e.bannerUrl||'';$('#ticket-tiers').innerHTML=(e.ticketTypes||[]).map(t=>`<div class="ticket-tier"><input class="field tier-name" value="${escapeHtml(t.name)}" placeholder="Ticket name" required><input class="field tier-price" type="number" min="0" value="${Number(t.price)}" placeholder="Price (NGN)" required><input class="field tier-quantity" type="number" min="1" value="${Number(t.quantity)}" placeholder="Quantity" required><button type="button" class="remove-tier" aria-label="Remove ticket type">×</button></div>`).join('');}catch(err){toast(friendly(err),'error');draftId='';}}
  const collect=()=>{const tiers=$$('.ticket-tier',form).map((row,i)=>({id:`tier-${i+1}`,name:$('.tier-name',row).value.trim(),price:Number($('.tier-price',row).value),quantity:Number($('.tier-quantity',row).value)})).filter(t=>t.name&&t.quantity>0);const fields=Object.fromEntries(['title','category','date','time','venue','city','description'].map(k=>[k,form.elements[k].value.trim()]));return {...fields,capacity:tiers.reduce((n,t)=>n+t.quantity,0),ticketTypes:tiers,posterUrl:form.elements.posterUrl.value,bannerUrl:form.elements.bannerUrl.value};};
  const saveDraft=$('#save-event-draft');saveDraft?.addEventListener('click',async()=>{const data=collect();if(!data.title||!data.date||!data.ticketTypes.length){toast('Add an event name, date and at least one valid ticket type before saving.','error');return;}saveDraft.disabled=true;saveDraft.textContent='Saving…';try{const result=await createEventRecord(data,form.elements.poster.files[0],form.elements.banner.files[0],{draft:true,eventId:draftId||undefined});draftId=result.id;form.elements.posterUrl.value=result.posterUrl;form.elements.bannerUrl.value=result.bannerUrl;form.elements.poster.value='';form.elements.banner.value='';history.replaceState({},'',`sell.html?draft=${encodeURIComponent(draftId)}`);toast('Draft saved. You can come back to it anytime.');}catch(err){toast(friendly(err),'error');}finally{saveDraft.disabled=false;saveDraft.textContent='Save draft';}});
  form.addEventListener('submit',async ev=>{ev.preventDefault();const btn=$('button[type="submit"]',form);const data=collect();if(!data.ticketTypes.length){toast('Add at least one valid ticket type.','error');return;}btn.disabled=true;btn.textContent='Publishing…';try{if(draftId){const saved=await createEventRecord(data,form.elements.poster.files[0],form.elements.banner.files[0],{draft:true,eventId:draftId});form.elements.posterUrl.value=saved.posterUrl;form.elements.bannerUrl.value=saved.bannerUrl;const result=await createEventRecord(data,null,null,{publishDraft:true,eventId:draftId});location.href=`event.html?id=${result.id||draftId}`;}else{const result=await createEventRecord(data,form.elements.poster.files[0],form.elements.banner.files[0]);location.href=`event.html?id=${result.id}`;}}catch(err){toast(friendly(err),'error');btn.disabled=false;btn.textContent='Publish event ↗';}});
  $('#add-tier')?.addEventListener('click',()=>{const list=$('#ticket-tiers'),row=document.createElement('div');row.className='ticket-tier';row.innerHTML='<input class="field tier-name" placeholder="Ticket name" required><input class="field tier-price" type="number" min="0" placeholder="Price (NGN)" required><input class="field tier-quantity" type="number" min="1" placeholder="Quantity" required><button type="button" class="remove-tier" aria-label="Remove ticket type">×</button>';list.append(row);row.querySelector('.remove-tier').addEventListener('click',()=>row.remove());});
  form.addEventListener('click',ev=>{if(ev.target.closest('.remove-tier'))ev.target.closest('.remove-tier').parentElement.remove();});
}

async function loadManageEvent(){const form=$('#manage-event-form');if(!form||!requireFirebase())return;const user=await authReady;if(!user){location.href='login.html';return;}const profile=await getCurrentProfile();if(!['organizer','admin'].includes(profile?.role)){location.href='dashboard.html';return;}const id=new URLSearchParams(location.search).get('id');try{const snap=await getDoc(doc(db,'events',id));if(!snap.exists()||snap.data().organizerUid!==user.uid)throw new Error('Event not found or you do not have access.');const e=snap.data();const editUsage=$('#event-edit-usage');if(editUsage)editUsage.textContent=`${Math.max(0,3-Number(e.editCount||0))} of 3 edits remaining.`;for(const key of ['title','category','date','time','city','venue','description'])if(form.elements[key])form.elements[key].value=e[key]||'';form.addEventListener('submit',async ev=>{ev.preventDefault();const btn=$('button[type="submit"]',form);btn.disabled=true;try{const data=Object.fromEntries(['title','category','date','time','city','venue','description'].map(k=>[k,form.elements[k].value.trim()]));const {apiRequest}=await import('./firebase.js');await apiRequest('event-update',{eventId:id,data});toast('Event updated.');location.href='dashboard.html';}catch(err){toast(friendly(err),'error');btn.disabled=false;}});}catch(err){form.innerHTML=`<div class="empty-state"><h2>Cannot manage event</h2><p>${escapeHtml(friendly(err))}</p><a href="dashboard.html">Back to dashboard</a></div>`;}}

async function handleCheckin() {
  const form = $('#checkin-form'); if (!form || !requireFirebase()) return;
  const user = await authReady;
  if (!user) { location.href = 'login.html'; return; }
  let busy = false;
  form.addEventListener('submit', async ev => {
    ev.preventDefault(); const code = $('#ticket-id').value.trim(); const result = $('#checkin-result');
    if (busy) return; busy = true; result.innerHTML = '<p class="muted">Checking…</p>';
    try {
      const { apiRequest } = await import('./firebase.js');
      const checked = await apiRequest('ticket-checkin', { code });
      result.innerHTML = `<p class="success-text">✓ Entry approved — ${escapeHtml(checked.attendee || 'Attendee')}</p>`;
    } catch (err) { result.innerHTML = `<p class="error-text">${escapeHtml(friendly(err))}</p>`; }
    finally { busy = false; }
  });
}

function setupSearch() {
  const search = $('#event-search'); const category = $('#category-filter'); const city = $('#city-filter');
  const apply = () => { const items = window.__events || []; const term = (search?.value || '').toLowerCase(); const cat = category?.value || ''; const loc = (city?.value || '').toLowerCase(); renderEventGrid(items.filter(e => (!term || `${e.title} ${e.venue} ${e.city} ${e.description}`.toLowerCase().includes(term)) && (!cat || e.category === cat) && (!loc || (e.city || '').toLowerCase().includes(loc)))); };
  [search,category,city].filter(Boolean).forEach(el => el.addEventListener('input', apply));
}

onAuthStateChanged(auth, async user => {
  // Make the current account state obvious on every app page.
  const nav = $('.app-nav');
  if (nav) {
    const base = location.pathname.includes('/html/') ? '' : 'html/';
    if (user) {
      let profile = null;
      try { profile = await getCurrentProfile(); } catch (err) { console.warn('Could not load account profile for navigation:', err); }
      const displayName = profile?.name || user.displayName || user.email || 'Signed-in user';
      const roleLabel = profile?.role === 'organizer' || profile?.role === 'admin' ? 'Organizer' : profile?.role === 'attendee' ? 'Attendee' : 'Setup required';
      nav.innerHTML = `<span class="account-identity"><span class="account-state-dot"></span><span><strong>${escapeHtml(displayName)}</strong><small>${roleLabel} · Signed in</small></span></span><a href="${base}${profile?.setupComplete ? "dashboard.html" : "onboarding.html"}">${profile?.setupComplete ? "Dashboard" : "Finish setup"}</a><a href="${base}profile.html">Profile</a><a href="#" data-action="logout">Sign out</a>`;
    } else {
      nav.innerHTML = `<span class="account-identity account-identity-out"><span class="account-state-dot"></span><span><strong>Not signed in</strong><small>Browsing as a guest</small></span></span><a href="${base}login.html">Sign in</a><a class="nav-cta" href="${base}signup.html">Create account</a>`;
    }
  }
  $$('[data-auth="user"]').forEach(el => el.textContent = user?.displayName || user?.email || 'Account');
  $$('[data-action="logout"]').forEach(el => {
    if (el.dataset.logoutBound) return;
    el.dataset.logoutBound = 'true';
    el.addEventListener('click', async ev => { ev.preventDefault(); try { await signOut(auth); location.href = '../index.html'; } catch (err) { toast(friendly(err, 'Could not sign out.'), 'error'); } });
  });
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
