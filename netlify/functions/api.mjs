import { createClient } from '@supabase/supabase-js';
import { MongoClient, ObjectId } from 'mongodb';
import { v2 as cloudinary } from 'cloudinary';
import { randomBytes, createHash } from 'node:crypto';
let clientPromise;
async function db(){if(!clientPromise){if(!process.env.MONGODB_URI)throw new Error('MONGODB_URI is missing.');clientPromise=new MongoClient(process.env.MONGODB_URI).connect();}const c=await clientPromise;return c.db(process.env.MONGODB_DB||'ticketr');}
const json=(statusCode,data)=>({statusCode,headers:{'Content-Type':'application/json','Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'Content-Type, Authorization','Access-Control-Allow-Methods':'POST, OPTIONS'},body:JSON.stringify(data)});
const isOrganizer=p=>['organizer','admin'].includes(p?.role);
async function paystack(path,body){const r=await fetch(`https://api.paystack.co${path}`,{method:body?'POST':'GET',headers:{Authorization:`Bearer ${process.env.PAYSTACK_SECRET_KEY}`,'Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{})});const j=await r.json();if(!r.ok||!j.status)throw new Error(j.message||'Paystack request failed.');return j.data;}
const sha=value=>createHash('sha256').update(value).digest('hex');
async function uniqueEntryCode(tickets){let code;do{code=randomBytes(6).toString('hex').toUpperCase();}while(await tickets.findOne({entryCode:code}));return code;}
const mailEscape=value=>String(value??'').replace(/[&<>\"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','\"':'&quot;',"'":'&#39;'}[c]));
async function sendTicketEmail(ticket,accessKey,baseUrl){
 if(!process.env.RESEND_API_KEY||!process.env.TICKETR_FROM_EMAIL)return false;
 try{
  const url=`${baseUrl}/html/ticket.html?id=${ticket.id}&access=${accessKey}`;
  const html=`<div style="font-family:Arial,sans-serif;max-width:560px;margin:auto;color:#171412"><h1 style="color:#ff5949">Your ticket is ready.</h1><p>You're going to <strong>${mailEscape(ticket.eventTitle)}</strong>.</p><p><strong>Attendee:</strong> ${mailEscape(ticket.ownerName)}<br><strong>Ticket:</strong> ${mailEscape(ticket.ticketTypeName)}<br><strong>Date:</strong> ${mailEscape(ticket.eventDate)}<br><strong>Venue:</strong> ${mailEscape(ticket.eventVenue||'See event details')}</p><p><a href="${url}" style="display:inline-block;background:#ff5949;color:#171412;padding:14px 20px;text-decoration:none;font-weight:bold">Open your ticket</a></p><p><strong>Your permanent 12-character entry code:</strong> ${mailEscape(ticket.entryCode||'Open your ticket to view your entry code')}</p><p>The QR code rotates. Your 12-character entry code stays the same until check-in. Both become inactive after successful check-in.</p><p>ticketR · A Creovah product</p></div>`;
  const r=await fetch('https://api.resend.com/emails',{method:'POST',headers:{Authorization:`Bearer ${process.env.RESEND_API_KEY}`,'Content-Type':'application/json'},body:JSON.stringify({from:process.env.TICKETR_FROM_EMAIL,to:[ticket.ownerEmail],subject:`Your ticket for ${ticket.eventTitle}`,html})});
  if(!r.ok){console.error('Ticket email failed',await r.text());return false;}return true;
 }catch(error){console.error('Ticket email unavailable; ticket remains issued.',error);return false;}
}
export async function handler(event){if(event.httpMethod==='OPTIONS')return json(200,{});if(event.httpMethod!=='POST')return json(405,{error:'Method not allowed'});try{
 const body=JSON.parse(event.body||'{}'),{action}=body;let user=null;
 const token=(event.headers.authorization||event.headers.Authorization||'').replace(/^Bearer\s+/i,'');
 if(token){const sb=createClient(process.env.SUPABASE_URL,process.env.SUPABASE_ANON_KEY);const {data,error}=await sb.auth.getUser(token);if(error||!data.user)return json(401,{error:'Your session expired. Sign in again.'});user=data.user;}
 const database=await db(),users=database.collection('users'),events=database.collection('events'),tickets=database.collection('tickets'),payments=database.collection('paymentReferences');
 const profile=()=>user?users.findOne({_id:user.id}):null;
 if(action==='profile'){if(!user)return json(401,{error:'Sign in required.'});return json(200,{data:await profile()});}
 if(action==='profile-upsert'){if(!user)return json(401,{error:'Sign in required.'});const p={_id:user.id,uid:user.id,email:user.email,name:String(body.name||user.email?.split('@')[0]||'TicketR user').slice(0,100),role:'attendee',createdAt:new Date()};await users.updateOne({_id:user.id},{$setOnInsert:p},{upsert:true});return json(200,{data:await profile()});}
 if(action==='onboard'){
  if(!user)return json(401,{error:'Sign in required.'});
  if(!['attendee','organizer'].includes(body.role)||!String(body.name||'').trim())return json(400,{error:'Enter your name and choose an account type.'});
  const existing=await profile();
  if(existing?.setupComplete===true)return json(409,{error:'Your account is already set up. Account roles cannot be changed here.'});
  const values={email:user.email,name:String(body.name).trim().slice(0,100),role:body.role,setupComplete:true,updatedAt:new Date()};
  if(existing)await users.updateOne({_id:user.id},{$set:values});
  else await users.insertOne({_id:user.id,uid:user.id,...values,createdAt:new Date()});
  return json(200,{data:await profile()});
 }
 if(action==='profile-update'){if(!user)return json(401,{error:'Sign in required.'});const name=String(body.data?.name||'').trim();if(!name||name.length>100)return json(400,{error:'Enter a valid name.'});const existing=await profile();if(!existing)return json(409,{error:'Complete account setup before editing your profile.'});await users.updateOne({_id:user.id},{$set:{name,updatedAt:new Date()}});return json(200,{data:await profile()});}
 if(action==='cloudinary-sign'){if(!user)return json(401,{error:'Sign in required.'});const p=await profile();if(!isOrganizer(p))return json(403,{error:'Organizer account required.'});cloudinary.config({cloud_name:process.env.CLOUDINARY_CLOUD_NAME,api_key:process.env.CLOUDINARY_API_KEY,api_secret:process.env.CLOUDINARY_API_SECRET});const timestamp=Math.round(Date.now()/1000),folder=`ticketr/events/${user.id}`;return json(200,{data:{cloudName:process.env.CLOUDINARY_CLOUD_NAME,apiKey:process.env.CLOUDINARY_API_KEY,timestamp,folder,signature:cloudinary.utils.api_sign_request({folder,timestamp},process.env.CLOUDINARY_API_SECRET)}});}
 if(action==='event-create'){if(!user)return json(401,{error:'Sign in required.'});const p=await profile();if(!isOrganizer(p))return json(403,{error:'Organizer account required.'});const e=body.event||{};if(!e.title||!e.date||!Array.isArray(e.ticketTypes)||!e.ticketTypes.length)return json(400,{error:'Event details and at least one ticket type are required.'});const record={...e,organizerUid:user.id,organizerName:p.name,status:'published',ticketsSold:0,ticketTypeSold:{},createdAt:new Date(),updatedAt:new Date()};const result=await events.insertOne(record);return json(200,{data:{id:String(result.insertedId)}});}
 if(action==='event-update'){
  if(!user)return json(401,{error:'Sign in required.'});
  const p=await profile();if(!isOrganizer(p))return json(403,{error:'Organizer account required.'});
  const id=new ObjectId(body.eventId),current=await events.findOne({_id:id,organizerUid:user.id});
  if(!current)return json(404,{error:'Event not found or you do not have access.'});
  const eventDate=new Date(`${String(current.date||'').slice(0,10)}T00:00:00Z`);
  if(!Number.isFinite(eventDate.getTime()))return json(400,{error:'This event has no valid scheduled date.'});
  if(eventDate.getTime()-Date.now()<=7*24*60*60*1000)return json(403,{error:'Event details are locked during the final 7 days before the event.'});
  if(Number(current.editCount||0)>=3)return json(403,{error:'You have used all 3 allowed event edits.'});
  const patch={...body.data};
  for(const k of ['_id','organizerUid','organizerName','ticketsSold','ticketTypeSold','createdAt','editCount','status'])delete patch[k];
  const updated=await events.updateOne({_id:id,organizerUid:user.id,$or:[{editCount:{$lt:3}},{editCount:{$exists:false}}]},{$set:{...patch,updatedAt:new Date()},$inc:{editCount:1}});
  if(!updated.matchedCount)return json(403,{error:'The event edit limit has been reached. Refresh the page and try again.'});
  return json(200,{data:{editCount:Number(current.editCount||0)+1}});
 }
 if(action==='event-delete'){if(!user)return json(401,{error:'Sign in required.'});const p=await profile();if(!isOrganizer(p))return json(403,{error:'Organizer account required.'});await events.updateOne({_id:new ObjectId(body.eventId),organizerUid:user.id},{$set:{status:'cancelled',updatedAt:new Date()}});return json(200,{data:true});}
 if(action==='ticket-free'||action==='payment-initialize'){
  if(!user)return json(401,{error:'Sign in to continue.'});
  const buyerProfile=await profile();
  if(isOrganizer(buyerProfile))return json(403,{error:'Organiser accounts cannot purchase tickets. Use an attendee account to buy tickets.'});
  const e=await events.findOne({_id:new ObjectId(body.eventId),status:'published'});if(!e)return json(404,{error:'Event unavailable.'});
  const tier=(e.ticketTypes||[]).find(t=>t.id===body.ticketTypeId);if(!tier)return json(400,{error:'Choose a valid ticket type.'});
  const attendees=Array.isArray(body.attendees)?body.attendees:[];
  if(!attendees.length||attendees.length>20)return json(400,{error:'Add between 1 and 20 attendee details.'});
  for(const a of attendees){if(!String(a.name||'').trim()||!/^\S+@\S+\.\S+$/.test(String(a.email||'').trim()))return json(400,{error:'Every ticket needs an attendee name and valid email.'});}
  const tierKey=String(tier.id).replace(/[^a-zA-Z0-9_-]/g,'_');
  let tierSold=Number(e.ticketTypeSold?.[tierKey]||0);if(!e.ticketTypeSold||e.ticketTypeSold[tierKey]===undefined){tierSold=await tickets.countDocuments({eventId:body.eventId,ticketTypeId:tier.id,status:{$in:['valid','checked-in']}});await events.updateOne({_id:e._id,[`ticketTypeSold.${tierKey}`]:{$exists:false}},{$set:{[`ticketTypeSold.${tierKey}`]:tierSold}});}const tierQty=Number(tier.quantity||0),remainingTier=Math.max(0,tierQty-tierSold);
  const capacity=Number(e.capacity||0),remainingOverall=capacity>0?Math.max(0,capacity-Number(e.ticketsSold||0)):Infinity;
  const available=Math.min(remainingTier,remainingOverall);
  if(attendees.length>available)return json(409,{error:`Only ${available} ticket${available===1?'':'s'} remain for this ticket type.`});
  const price=Number(tier.price||0);if(action==='ticket-free'&&price!==0)return json(400,{error:'This is not a free ticket.'});if(action==='payment-initialize'&&price<=0)return json(400,{error:'This ticket is free. Reserve it instead.'});
  if(action==='ticket-free'){
   const update=await events.findOneAndUpdate({_id:e._id, ...(capacity>0?{ticketsSold:{$lte:capacity-attendees.length}}:{}), [`ticketTypeSold.${tierKey}`]:{$lte:tierQty-attendees.length}},{$inc:{ticketsSold:attendees.length,[`ticketTypeSold.${tierKey}`]:attendees.length}},{returnDocument:'after'});
   if(!update)return json(409,{error:'Those tickets were just taken. Refresh availability and try again.'});
   const buyerProfile=await profile(),baseUrl=event.headers.origin||'https://ticket-r.netlify.app',created=[],ticketAccess=[];let mailed=0;
   for(const a of attendees){const accessKey=randomBytes(24).toString('hex');const doc={eventId:body.eventId,eventTitle:e.title,eventDate:e.date,eventVenue:e.venue,ownerUid:user.id,ownerName:String(a.name).trim().slice(0,100),ownerEmail:String(a.email).trim().toLowerCase(),buyerName:buyerProfile?.name||user.email,buyerEmail:user.email,ticketTypeId:tier.id,ticketTypeName:tier.name,price:0,status:'valid',checkedIn:false,entryCode:await uniqueEntryCode(tickets),accessHash:sha(accessKey),createdAt:new Date()};const ins=await tickets.insertOne(doc);const t={...doc,id:String(ins.insertedId)};created.push(t.id);ticketAccess.push({id:t.id,accessKey,ownerName:t.ownerName,ownerEmail:t.ownerEmail});if(await sendTicketEmail(t,accessKey,baseUrl))mailed++;}
   return json(200,{data:{ticketIds:created,ticketAccess,count:created.length,emailsSent:mailed}});
  }
  if(!process.env.PAYSTACK_SECRET_KEY)return json(500,{error:'Paystack is not configured on the server.'});
  const reference=`TR-${user.id.slice(0,8)}-${Date.now()}-${randomBytes(4).toString('hex')}`;const amount=Math.round(price*attendees.length*100);const buyer=await profile();
  const data=await paystack('/transaction/initialize',{email:user.email,amount,currency:'NGN',reference,callback_url:`${event.headers.origin||'https://ticket-r.netlify.app'}/html/payment-success.html`,metadata:{uid:user.id,eventId:body.eventId,ticketTypeId:tier.id,ticketTypeName:tier.name,eventTitle:e.title,attendees,quantity:attendees.length}});
  await payments.insertOne({reference,uid:user.id,eventId:body.eventId,ticketTypeId:tier.id,attendees,quantity:attendees.length,amount,status:'initialized',createdAt:new Date()});return json(200,{data:{authorizationUrl:data.authorization_url,reference}});
 }
 if(action==='payment-verify'){
  if(!user)return json(401,{error:'Sign in to verify payment.'});const reference=String(body.reference||'');if(!reference)return json(400,{error:'Payment reference is missing.'});
  const saved=await payments.findOne({reference,uid:user.id});if(!saved)return json(404,{error:'Payment reference not found for this account.'});
  const prior=await tickets.find({paymentReference:reference}).toArray();if(prior.length)return json(200,{data:{ticketIds:prior.map(x=>String(x._id)),ticketId:String(prior[0]._id),success:true}});
  const tx=await paystack(`/transaction/verify/${encodeURIComponent(reference)}`);if(tx.status!=='success'||Number(tx.amount)!==Number(saved.amount)||tx.currency!=='NGN')return json(400,{error:'Payment has not been confirmed.'});
  const e=await events.findOne({_id:new ObjectId(saved.eventId),status:'published'});if(!e)return json(409,{error:'Event is no longer available. Contact support with your payment reference.'});const tier=(e.ticketTypes||[]).find(t=>t.id===saved.ticketTypeId);if(!tier)return json(409,{error:'Ticket type no longer exists.'});
  const count=saved.attendees?.length||1,tierKey=String(tier.id).replace(/[^a-zA-Z0-9_-]/g,'_'),capacity=Number(e.capacity||0),tierQty=Number(tier.quantity||0);if(!e.ticketTypeSold||e.ticketTypeSold[tierKey]===undefined){const previous=await tickets.countDocuments({eventId:saved.eventId,ticketTypeId:tier.id,status:{$in:['valid','checked-in']}});await events.updateOne({_id:e._id,[`ticketTypeSold.${tierKey}`]:{$exists:false}},{$set:{[`ticketTypeSold.${tierKey}`]:previous}});}
  const reservation=await events.findOneAndUpdate({_id:e._id,...(capacity>0?{ticketsSold:{$lte:capacity-count}}:{}),[`ticketTypeSold.${tierKey}`]:{$lte:tierQty-count}},{$inc:{ticketsSold:count,[`ticketTypeSold.${tierKey}`]:count}},{returnDocument:'after'});
  if(!reservation)return json(409,{error:'Not enough tickets remain to fulfil this purchase. Contact support with your payment reference.'});
  const baseUrl=event.headers.origin||'https://ticket-r.netlify.app',created=[],ticketAccess=[],buyer=await profile();let mailed=0;
  for(const a of (saved.attendees||[{name:buyer?.name||user.email,email:user.email}])){const accessKey=randomBytes(24).toString('hex');const doc={eventId:saved.eventId,eventTitle:e.title,eventDate:e.date,eventVenue:e.venue,ownerUid:user.id,ownerName:String(a.name||'Attendee').trim().slice(0,100),ownerEmail:String(a.email).trim().toLowerCase(),buyerName:buyer?.name||user.email,buyerEmail:user.email,ticketTypeId:tier.id,ticketTypeName:tier.name,price:Number(tier.price),status:'valid',checkedIn:false,entryCode:await uniqueEntryCode(tickets),paymentReference:reference,paymentStatus:'success',accessHash:sha(accessKey),createdAt:new Date()};const ins=await tickets.insertOne(doc);const t={...doc,id:String(ins.insertedId)};created.push(t.id);ticketAccess.push({id:t.id,accessKey,ownerName:t.ownerName,ownerEmail:t.ownerEmail});if(await sendTicketEmail(t,accessKey,baseUrl))mailed++;}
  await payments.updateOne({reference},{$set:{status:'success',verifiedAt:new Date()}});return json(200,{data:{ticketIds:created,ticketId:created[0],ticketAccess,success:true,emailsSent:mailed}});
 }
 if(action==='ticket-token'){
  let id;try{id=new ObjectId(String(body.ticketId));}catch{return json(400,{error:'Invalid ticket.'});}const t=await tickets.findOne({_id:id});if(!t)return json(404,{error:'Ticket not found.'});
  const access=String(body.accessKey||'');const authorized=(user&&t.ownerUid===user.id)||(access&&t.accessHash&&sha(access)===t.accessHash);if(!authorized)return json(403,{error:'This ticket link is invalid. Open the ticket from the email sent to its attendee.'});
  if(t.status!=='valid'||t.checkedIn)return json(409,{error:'This ticket has already been checked in or is no longer valid.'});
  let entryCode=t.entryCode;if(!entryCode){entryCode=await uniqueEntryCode(tickets);await tickets.updateOne({_id:id,status:'valid',checkedIn:false,entryCode:{$exists:false}},{$set:{entryCode}});}const qrToken=randomBytes(16).toString('hex').toUpperCase(),expiresAt=new Date(Date.now()+30000);await tickets.updateOne({_id:id,status:'valid',checkedIn:false},{$set:{qrToken,qrTokenExpiresAt:expiresAt}});return json(200,{data:{qrPayload:`TRQR:${String(t._id)}:${qrToken}`,entryCode,refreshIn:25000,expiresAt:expiresAt.toISOString(),ticket:{id:String(t._id),eventTitle:t.eventTitle,eventDate:t.eventDate,eventVenue:t.eventVenue,ownerName:t.ownerName,ownerEmail:t.ownerEmail,ticketTypeName:t.ticketTypeName}}});
 }
 if(action==='organizer-tickets'){if(!user)return json(401,{error:'Sign in required.'});const p=await profile();if(!isOrganizer(p))return json(403,{error:'Organizer account required.'});const own=await events.find({organizerUid:user.id}).project({_id:1}).toArray();const ids=own.map(x=>String(x._id));if(!ids.length)return json(200,{data:[]});const rows=await tickets.find({eventId:{$in:ids}}).sort({createdAt:-1}).limit(100).toArray();return json(200,{data:rows.map(x=>({...x,id:String(x._id)}))});}
 if(action==='ticket-checkin'){
  if(!user)return json(401,{error:'Sign in required.'});const p=await profile();if(!isOrganizer(p))return json(403,{error:'Organizer account required.'});
  const supplied=String(body.code||'').trim().toUpperCase();let t,consumeFilter;
  const qrMatch=supplied.match(/^TRQR:([A-F0-9]{24}):([A-F0-9]{32})$/);
  if(qrMatch){let qrId;try{qrId=new ObjectId(qrMatch[1]);}catch{return json(409,{error:'This QR code is invalid.'});}t=await tickets.findOne({_id:qrId,qrToken:qrMatch[2],qrTokenExpiresAt:{$gt:new Date()},status:'valid',checkedIn:false});consumeFilter={_id:qrId,qrToken:qrMatch[2],qrTokenExpiresAt:{$gt:new Date()},status:'valid',checkedIn:false};}
  else if(/^[A-F0-9]{12}$/.test(supplied)){t=await tickets.findOne({entryCode:supplied,status:'valid',checkedIn:false});consumeFilter={_id:t?._id,entryCode:supplied,status:'valid',checkedIn:false};}
  else return json(409,{error:'Enter the 12-character entry code or scan the current ticket QR code.'});
  if(!t)return json(409,{error:'That QR code has expired, or the entry code is invalid or already used.'});const e=await events.findOne({_id:new ObjectId(t.eventId),organizerUid:user.id});if(!e)return json(403,{error:'This ticket is not for one of your events.'});
  const result=await tickets.updateOne(consumeFilter,{$set:{status:'checked-in',checkedIn:true,checkedInAt:new Date()},$unset:{qrToken:'',qrTokenExpiresAt:''}});if(!result.modifiedCount)return json(409,{error:'Ticket already used or invalid.'});
  return json(200,{data:{success:true,attendee:t.ownerName||t.ownerEmail,event:t.eventTitle}});
 }
 if(['get','list','update','delete'].includes(action)){const allowed=['users','events','tickets'];if(!allowed.includes(body.collection))return json(400,{error:'Invalid collection.'});if(!user&&!(body.collection==='events'&&(action==='get'||action==='list')))return json(401,{error:'Sign in required.'});const col=database.collection(body.collection);if(action==='get'){let filter={_id:body.collection==='events'||body.collection==='tickets'?new ObjectId(body.id):body.id};if(body.collection==='tickets')filter.ownerUid=user.id;if(body.collection==='users'&&body.id!==user.id)return json(403,{error:'Not allowed.'});if(body.collection==='events'){const e=await col.findOne(filter);if(e&&e.status!=='published'&&e.organizerUid!==user.id)return json(404,{error:'Not found.'});if(!e)return json(200,{data:null});const soldRows=await tickets.aggregate([{$match:{eventId:body.id,status:{$in:['valid','checked-in']}}},{$group:{_id:'$ticketTypeId',count:{$sum:1}}}]).toArray();const sold={...(e.ticketTypeSold||{})};for(const row of soldRows){const key=String(row._id).replace(/[^a-zA-Z0-9_-]/g,'_');if(sold[key]===undefined)sold[key]=row.count;}return json(200,{data:{...e,ticketTypeSold:sold,id:String(e._id)}});}const x=await col.findOne(filter);return json(200,{data:x?{...x,id:String(x._id)}:null});}
 if(action==='list'){let filter={};for(const c of body.clauses||[])if(c.kind==='where'&&c.op==='==')filter[c.field]=c.value;if(body.collection==='users')filter._id=user.id;if(body.collection==='tickets')filter.ownerUid=user.id;if(body.collection==='events'&&(!user||filter.organizerUid!==user.id))filter.status='published';let cursor=col.find(filter);const sort=(body.clauses||[]).find(c=>c.kind==='orderBy');if(sort)cursor=cursor.sort({[sort.field]:sort.direction==='desc'?-1:1});const lim=(body.clauses||[]).find(c=>c.kind==='limit');if(lim)cursor=cursor.limit(Math.min(Number(lim.value)||60,100));const rows=await cursor.toArray();return json(200,{data:rows.map(x=>({...x,id:String(x._id)}))});}
 if(action==='update'){if(body.collection==='users'){if(body.id!==user.id)return json(403,{error:'Not allowed.'});const patch={...body.data};for(const k of ['role','_id','uid','email','createdAt'])delete patch[k];await col.updateOne({_id:user.id},{$set:{...patch,updatedAt:new Date()}});return json(200,{data:true});}if(body.collection==='tickets')return json(403,{error:'Tickets can only be changed by secure ticket actions.'});if(body.collection==='events'){const p=await profile();if(!isOrganizer(p))return json(403,{error:'Organizer account required.'});const patch={...body.data};for(const k of ['_id','organizerUid','ticketsSold','createdAt'])delete patch[k];await col.updateOne({_id:new ObjectId(body.id),organizerUid:user.id},{$set:{...patch,updatedAt:new Date()}});return json(200,{data:true});}}
 if(action==='delete'){if(body.collection!=='events')return json(403,{error:'Not allowed.'});const p=await profile();if(!isOrganizer(p))return json(403,{error:'Organizer account required.'});await col.updateOne({_id:new ObjectId(body.id),organizerUid:user.id},{$set:{status:'cancelled',updatedAt:new Date()}});return json(200,{data:true});}}
 return json(400,{error:'Unknown action.'});
 }catch(err){console.error(err);return json(500,{error:err.message||'Server error'});}}
