import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm';
import { SUPABASE_URL, SUPABASE_ANON_KEY } from './config.js';
export const configured = /^https:\/\//.test(SUPABASE_URL) && !SUPABASE_URL.includes('YOUR_') && SUPABASE_ANON_KEY && !SUPABASE_ANON_KEY.includes('YOUR_');
export const auth = { currentUser: null };
function normalizeUser(user){ if(!user) return null; return Object.assign(user,{uid:user.id,displayName:user.user_metadata?.display_name||user.user_metadata?.full_name||user.email?.split('@')[0]||'',getIdToken:async()=>{const {data:{session}}=await supabase.auth.getSession();if(!session?.access_token)throw new Error('Your session has expired. Please sign in again.');return session.access_token;}}); }
export const db = {};
const supabase = configured ? createClient(SUPABASE_URL, SUPABASE_ANON_KEY, { auth:{ persistSession:true, autoRefreshToken:true, detectSessionInUrl:true } }) : null;
let authCallbacks=[];
if(supabase){ supabase.auth.getSession().then(({data})=>{auth.currentUser=normalizeUser(data.session?.user||null);authCallbacks.forEach(cb=>cb(auth.currentUser));}); supabase.auth.onAuthStateChange((_event,session)=>{auth.currentUser=normalizeUser(session?.user||null);authCallbacks.forEach(cb=>cb(auth.currentUser));}); }
export function onAuthStateChanged(_auth,cb){authCallbacks.push(cb); if(auth.currentUser) queueMicrotask(()=>cb(auth.currentUser)); return ()=>authCallbacks=authCallbacks.filter(x=>x!==cb);}
export async function createUserWithEmailAndPassword(_auth,email,password,name){const {data,error}=await supabase.auth.signUp({email,password,options:{data:{display_name:name,full_name:name},emailRedirectTo:new URL('/html/auth-callback.html',location.origin).href}});if(error)throw error;if(data.session)auth.currentUser=normalizeUser(data.session.user);return {user:data.session?auth.currentUser:null,needsConfirmation:!data.session};}
export async function signInWithEmailAndPassword(_auth,email,password){const {data,error}=await supabase.auth.signInWithPassword({email,password});if(error)throw error;auth.currentUser=normalizeUser(data.user);return {user:auth.currentUser};}
export async function signOut(options){const {error}=await supabase.auth.signOut(options);if(error)throw error;auth.currentUser=null;}
export async function updateProfile(user,patch){if(patch.displayName){const {error}=await supabase.auth.updateUser({data:{...user.user_metadata,display_name:patch.displayName,full_name:patch.displayName}});if(error)throw error;user.user_metadata={...user.user_metadata,display_name:patch.displayName};}return user;}
export const GoogleAuthProvider=class{};
export async function signInWithPopup(options={}){if(options.admin)sessionStorage.setItem('ticketR_admin_login','1');else sessionStorage.removeItem('ticketR_admin_login');if(!supabase)throw new Error('Supabase is not configured.');const {error}=await supabase.auth.signInWithOAuth({provider:'google',options:{redirectTo:new URL('/html/auth-callback.html',location.origin).href}});if(error)throw error;}
async function api(action,payload={}){const {data:{session}}=await supabase.auth.getSession();const r=await fetch('/.netlify/functions/api',{method:'POST',headers:{'Content-Type':'application/json',...(session?{Authorization:`Bearer ${session.access_token}`}:{})},body:JSON.stringify({action,...payload})});const j=await r.json();if(!r.ok&&['suspended','blocked','removed'].includes(j.code))accountNotice(j);if(!r.ok)throw new Error(j.error||'Request failed');return j.data;}
function accountNotice({code,error}){
  if(document.querySelector('.account-notice'))return;
  const box=document.createElement('div');box.className='account-notice';box.setAttribute('role','alert');
  const text=document.createElement('p');text.textContent=error;
  const button=document.createElement('button');button.type='button';button.textContent=code==='suspended'?'OK':'Sign out';
  button.addEventListener('click',async()=>{box.remove();if(code!=='suspended'){await supabase.auth.signOut();location.href='/index.html';}});
  box.append(text,button);document.body.append(box);
}
export const collection=(_db,name)=>({name}); export const doc=(_db,name,id)=>({name,id});
export const where=(field,op,value)=>({kind:'where',field,op,value}); export const orderBy=(field,direction='asc')=>({kind:'orderBy',field,direction}); export const limit=n=>({kind:'limit',value:n}); export const query=(col,...clauses)=>({name:col.name,clauses});
export async function getDoc(ref){const item=await api('get',{collection:ref.name,id:ref.id});return {exists:()=>!!item,data:()=>item};}
export async function getDocs(q){const items=await api('list',{collection:q.name,clauses:q.clauses||[]});return {docs:items.map(x=>({id:x.id,data:()=>x})),empty:!items.length};}
export async function updateDoc(ref,data){return api('update',{collection:ref.name,id:ref.id,data});}
export async function deleteDoc(ref){return api('delete',{collection:ref.name,id:ref.id});}
export async function ensureProfile(user){if(!user)return null;return api('profile');}
export async function getExistingProfile(){return auth.currentUser?api('profile'):null;}
export async function getCurrentProfile(){return auth.currentUser?ensureProfile(auth.currentUser):null;}
export async function completeOnboarding(user,displayName,role){if(!user)throw Error('Please sign in.');return api('onboard',{name:displayName,role});}
export async function createEventRecord(data,posterFile){let posterUrl='',posterPublicId='';if(posterFile){if(posterFile.size>5*1024*1024)throw Error('Poster must be under 5MB.');const signed=await api('cloudinary-sign',{folder:`ticketr/events/${auth.currentUser.id}`});const fd=new FormData();fd.append('file',posterFile);fd.append('api_key',signed.apiKey);fd.append('timestamp',signed.timestamp);fd.append('signature',signed.signature);fd.append('folder',signed.folder);const r=await fetch(`https://api.cloudinary.com/v1_1/${signed.cloudName}/image/upload`,{method:'POST',body:fd});const j=await r.json();if(!r.ok)throw Error(j.error?.message||'Poster upload failed.');posterUrl=j.secure_url;posterPublicId=j.public_id;}return api('event-create',{event:{...data,posterUrl,posterPublicId}});}
export async function registerFreeTicket(eventId,ticketTypeId){return api('ticket-free',{eventId,ticketTypeId});}
export const ref=()=>({}); export const uploadBytes=async()=>{throw Error('Use the signed Cloudinary upload flow.');}; export const getDownloadURL=async()=>''; export const storage={};

export async function apiRequest(action,payload={}){return api(action,payload);}
export async function updateAccountProfile(data){return api('profile-update',{data});}
export async function verifyAndCheckIn(ticketId){return api('ticket-checkin',{ticketId});}

// Admins must use admin-login.html. Returns true (and ends the session) if an admin came through the normal sign-in.
export async function turnAwayAdmin(profile){
  if(profile?.role!=='admin')return false;
  await signOut({scope:'local'});
  sessionStorage.removeItem('ticketR_return');
  const box=document.createElement('div');box.className='word-alert';
  box.innerHTML='<div role="alertdialog" aria-modal="true" aria-labelledby="admin-turned-away"><h2 id="admin-turned-away">really bro?☹️😏🫴</h2><button class="button" type="button">sorry daddy🥺😭🥹</button></div>';
  document.body.append(box);
  const leave=box.querySelector('button');leave.addEventListener('click',()=>location.replace('/index.html'));leave.focus();
  return true;
}
