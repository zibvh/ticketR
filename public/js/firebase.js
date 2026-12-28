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
export async function createUserWithEmailAndPassword(_auth,email,password){const {data,error}=await supabase.auth.signUp({email,password});if(error)throw error;auth.currentUser=normalizeUser(data.user);return {user:auth.currentUser};}
export async function signInWithEmailAndPassword(_auth,email,password){const {data,error}=await supabase.auth.signInWithPassword({email,password});if(error)throw error;auth.currentUser=normalizeUser(data.user);return {user:auth.currentUser};}
export async function signOut(){const {error}=await supabase.auth.signOut();if(error)throw error;auth.currentUser=null;}
export async function updateProfile(user,patch){if(patch.displayName){const {error}=await supabase.auth.updateUser({data:{...user.user_metadata,display_name:patch.displayName,full_name:patch.displayName}});if(error)throw error;user.user_metadata={...user.user_metadata,display_name:patch.displayName};}return user;}
export const GoogleAuthProvider=class{};
export async function signInWithPopup(){if(!supabase)throw new Error('Supabase is not configured.');const {error}=await supabase.auth.signInWithOAuth({provider:'google',options:{redirectTo:new URL('/html/auth-callback.html',location.origin).href}});if(error)throw error;}
async function api(action,payload={}){const {data:{session}}=await supabase.auth.getSession();const r=await fetch('/.netlify/functions/api',{method:'POST',headers:{'Content-Type':'application/json',...(session?{Authorization:`Bearer ${session.access_token}`}:{})},body:JSON.stringify({action,...payload})});const j=await r.json();if(!r.ok)throw new Error(j.error||'Request failed');return j.data;}
export const collection=(_db,name)=>({name}); export const doc=(_db,name,id)=>({name,id});
export const where=(field,op,value)=>({kind:'where',field,op,value}); export const orderBy=(field,direction='asc')=>({kind:'orderBy',field,direction}); export const limit=n=>({kind:'limit',value:n}); export const query=(col,...clauses)=>({name:col.name,clauses});
export async function getDoc(ref){const item=await api('get',{collection:ref.name,id:ref.id});return {exists:()=>!!item,data:()=>item};}
export async function getDocs(q){const items=await api('list',{collection:q.name,clauses:q.clauses||[]});return {docs:items.map(x=>({id:x.id,data:()=>x})),empty:!items.length};}
export async function updateDoc(ref,data){return api('update',{collection:ref.name,id:ref.id,data});}
export async function deleteDoc(ref){return api('delete',{collection:ref.name,id:ref.id});}
export async function ensureProfile(user,displayName=''){let p=await api('profile');if(!p)p=await api('profile-upsert',{name:displayName||user.user_metadata?.display_name||user.email?.split('@')[0]||'TicketR user'});return p;}
export async function getExistingProfile(){return auth.currentUser?api('profile'):null;}
export async function getCurrentProfile(){return auth.currentUser?ensureProfile(auth.currentUser):null;}
export async function completeOnboarding(user,displayName,role){if(!user)throw Error('Please sign in.');return api('onboard',{name:displayName,role});}
export async function createEventRecord(data,posterFile){let posterUrl='',posterPublicId='';if(posterFile){if(posterFile.size>5*1024*1024)throw Error('Poster must be under 5MB.');const signed=await api('cloudinary-sign',{folder:`ticketr/events/${auth.currentUser.id}`});const fd=new FormData();fd.append('file',posterFile);fd.append('api_key',signed.apiKey);fd.append('timestamp',signed.timestamp);fd.append('signature',signed.signature);fd.append('folder',signed.folder);const r=await fetch(`https://api.cloudinary.com/v1_1/${signed.cloudName}/image/upload`,{method:'POST',body:fd});const j=await r.json();if(!r.ok)throw Error(j.error?.message||'Poster upload failed.');posterUrl=j.secure_url;posterPublicId=j.public_id;}return api('event-create',{event:{...data,posterUrl,posterPublicId}});}
export async function registerFreeTicket(eventId,ticketTypeId){return api('ticket-free',{eventId,ticketTypeId});}
export const ref=()=>({}); export const uploadBytes=async()=>{throw Error('Use the signed Cloudinary upload flow.');}; export const getDownloadURL=async()=>''; export const storage={};

export async function apiRequest(action,payload={}){return api(action,payload);}
export async function updateAccountProfile(data){return api('profile-update',{data});}
export async function verifyAndCheckIn(ticketId){return api('ticket-checkin',{ticketId});}
