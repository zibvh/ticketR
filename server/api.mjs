import { initializeApp, cert, getApps } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { MongoClient, ObjectId } from 'mongodb';
import { v2 as cloudinary } from 'cloudinary';
import { randomBytes, createHash, createHmac, timingSafeEqual } from 'node:crypto';
let clientPromise;
function firebaseAdminAuth(){
 if(!getApps().length){
  const raw=process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
  if(!raw)throw new Error('FIREBASE_SERVICE_ACCOUNT_JSON is missing from the server environment.');
  let credentials;try{credentials=JSON.parse(raw);}catch{throw new Error('FIREBASE_SERVICE_ACCOUNT_JSON must contain valid service-account JSON.');}
  initializeApp({credential:cert(credentials),projectId:credentials.project_id||'ticketr-7bb46'});
 }
 return getAuth();
}
async function client(){if(!clientPromise){if(!process.env.MONGODB_URI)throw new Error('MONGODB_URI is missing.');clientPromise=new MongoClient(process.env.MONGODB_URI).connect();}return clientPromise;}
async function db(){return (await client()).db(process.env.MONGODB_DB||'ticketr');}
const json=(statusCode,data)=>({statusCode,headers:{'Content-Type':'application/json','Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'Content-Type, Authorization','Access-Control-Allow-Methods':'POST, OPTIONS'},body:JSON.stringify(data)});
const isOrganizer=p=>['organizer','admin'].includes(p?.role);
async function paystack(path,body){
 const controller=new AbortController();
 const timeout=setTimeout(()=>controller.abort(),12000);
 try{
  const r=await fetch(`https://api.paystack.co${path}`,{method:body?'POST':'GET',headers:{Authorization:`Bearer ${process.env.PAYSTACK_SECRET_KEY}`,'Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{}),signal:controller.signal});
  let j;try{j=await r.json();}catch{throw new Error('Paystack returned an unreadable response. Please try again.');}
  if(!r.ok||!j.status)throw new Error(j.message||'Paystack request failed.');
  return j.data;
 }catch(error){
  if(error?.name==='AbortError')throw new Error('Paystack took too long to respond. Please try again.');
  throw error;
 }finally{clearTimeout(timeout);}
}
const sha=value=>createHash('sha256').update(value).digest('hex');
async function uniqueEntryCode(tickets){let code;do{code=randomBytes(6).toString('hex').toUpperCase();}while(await tickets.findOne({entryCode:code}));return code;}
const mailEscape=value=>String(value??'').replace(/[&<>\"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','\"':'&quot;',"'":'&#39;'}[c]));
async function sendTicketEmail(ticket,accessKey,baseUrl){
 if(!process.env.RESEND_API_KEY||!process.env.TICKETR_FROM_EMAIL)return false;
 try{
  const url=`${baseUrl}/html/ticket.html?id=${ticket.id}&access=${accessKey}`;
  const html=`<div style="font-family:Arial,sans-serif;max-width:560px;margin:auto;color:#171412"><h1 style="color:#ff5949">Your ticket is ready.</h1><p>You're going to <strong>${mailEscape(ticket.eventTitle)}</strong>.</p><p><strong>Attendee:</strong> ${mailEscape(ticket.ownerName)}<br><strong>Ticket:</strong> ${mailEscape(ticket.ticketTypeName)}<br><strong>Date:</strong> ${mailEscape(ticket.eventDate)}<br><strong>Venue:</strong> ${mailEscape(ticket.eventVenue||'See event details')}</p><p><a href="${url}" style="display:inline-block;background:#ff5949;color:#171412;padding:14px 20px;text-decoration:none;font-weight:bold">Open your ticket</a></p><p><strong>Your permanent 12-character entry code:</strong> ${mailEscape(ticket.entryCode||'Open your ticket to view your entry code')}</p><p>Your QR code and 12-character entry code work once. Do not share them.</p><p>ticketR · A Creovah product</p></div>`;
  const r=await fetch('https://api.resend.com/emails',{method:'POST',headers:{Authorization:`Bearer ${process.env.RESEND_API_KEY}`,'Content-Type':'application/json'},body:JSON.stringify({from:process.env.TICKETR_FROM_EMAIL,to:[ticket.ownerEmail],subject:`Your ticket for ${ticket.eventTitle}`,html})});
  if(!r.ok){console.error('Ticket email failed',await r.text());return false;}return true;
 }catch(error){console.error('Ticket email unavailable; ticket remains issued.',error);return false;}
}
const tierKeyOf=id=>String(id).replace(/[^a-zA-Z0-9_-]/g,'_');
const baseUrlOf=event=>(process.env.URL||event.headers.origin||'https://ticketr.onrender.com').replace(/\/$/,'');
// Derived from the ticket id, so the same private link can be rebuilt on any later request.
const accessKeyFor=id=>createHmac('sha256',process.env.TICKET_ACCESS_SECRET||process.env.PAYSTACK_SECRET_KEY||process.env.MONGODB_URI).update(`ticket:${id}`).digest('hex').slice(0,48);
const accessList=rows=>rows.map(t=>({id:String(t._id),accessKey:accessKeyFor(String(t._id)),ownerName:t.ownerName,ownerEmail:t.ownerEmail}));
class SoldOut extends Error{}
async function seedSold(events,tickets,e,eventId,tierId){
 const key=tierKeyOf(tierId);if(e.ticketTypeSold?.[key]!==undefined)return;
 const sold=await tickets.countDocuments({eventId,ticketTypeId:tierId,status:{$in:['valid','checked-in']}});
 await events.updateOne({_id:e._id,[`ticketTypeSold.${key}`]:{$exists:false}},{$set:{[`ticketTypeSold.${key}`]:sold}});
}
// Runs inside a transaction: stock is reserved and tickets are written together, or not at all.
async function createTickets(database,session,{e,eventId,tier,attendees,uid,buyerName,buyerEmail,price,extra={}}){
 const events=database.collection('events'),tickets=database.collection('tickets');
 const key=tierKeyOf(tier.id),n=attendees.length,capacity=Number(e.capacity||0);
 const reserved=await events.findOneAndUpdate({_id:e._id,status:'published',...(capacity>0?{ticketsSold:{$lte:capacity-n}}:{}),[`ticketTypeSold.${key}`]:{$lte:Number(tier.quantity||0)-n}},{$inc:{ticketsSold:n,[`ticketTypeSold.${key}`]:n}},{returnDocument:'after',session});
 if(!reserved)throw new SoldOut('Not enough tickets remain.');
 const docs=[];
 for(const a of attendees){const _id=new ObjectId();docs.push({_id,eventId,eventTitle:e.title,eventDate:e.date,eventVenue:e.venue,ownerUid:uid,ownerName:String(a.name||'Attendee').trim().slice(0,100),ownerEmail:String(a.email).trim().toLowerCase(),buyerName,buyerEmail,ticketTypeId:tier.id,ticketTypeName:tier.name,price,status:'valid',checkedIn:false,entryCode:await uniqueEntryCode(tickets),accessHash:sha(accessKeyFor(String(_id))),createdAt:new Date(),...extra});}
 await tickets.insertMany(docs,{session});
 return docs;
}
async function inTransaction(work){const session=(await client()).startSession();try{let out;await session.withTransaction(async()=>{out=await work(session);});return out;}finally{await session.endSession();}}
// Sale notices for the organiser and the platform owner. A mail failure never affects the tickets.
async function sendMail(to,subject,lines){
 if(!to||!process.env.RESEND_API_KEY||!process.env.TICKETR_FROM_EMAIL)return;
 try{
  const r=await fetch('https://api.resend.com/emails',{method:'POST',headers:{Authorization:`Bearer ${process.env.RESEND_API_KEY}`,'Content-Type':'application/json'},body:JSON.stringify({from:process.env.TICKETR_FROM_EMAIL,to:[to],subject,html:`<div style="font-family:Arial,sans-serif;color:#171412">${lines.map(l=>`<p>${mailEscape(l)}</p>`).join('')}</div>`})});
  if(!r.ok)console.error('Sale email failed',await r.text());
 }catch(error){console.error('Sale email unavailable',error);}
}
async function emailSale(database,saved,e,paystackFee){
 try{
  const organiser=await database.collection('users').findOne({_id:e.organizerUid});
  const naira=k=>`NGN ${(k/100).toLocaleString('en-NG',{minimumFractionDigits:2})}`;
  const fee=saved.platformFee||0,sale=[`Event: ${e.title}`,`Tickets: ${saved.quantity}`,`Buyer paid: ${naira(saved.amount)}`,`Reference: ${saved.reference}`];
  await Promise.all([
   sendMail(organiser?.email,`New sale: ${e.title}`,[...sale,`Your share: ${naira(saved.amount-fee-paystackFee)}`]),
   sendMail(process.env.PLATFORM_EMAIL,`ticketR fee: ${naira(fee)} from ${e.title}`,[...sale,`Your fee: ${naira(fee)}`])
  ]);
 }catch(error){console.error('Sale email unavailable',error);}
}
async function emailTickets(rows,baseUrl){const sent=await Promise.all(rows.map(t=>sendTicketEmail({...t,id:String(t._id)},accessKeyFor(String(t._id)),baseUrl)));return sent.filter(Boolean).length;}
// Used by both the browser return and the Paystack webhook. Safe to call any number of times.
async function fulfilPayment(database,reference,baseUrl){
 const payments=database.collection('paymentReferences'),tickets=database.collection('tickets'),events=database.collection('events'),users=database.collection('users');
 const saved=await payments.findOne({reference});if(!saved)return {status:404,error:'Payment reference not found.'};
 const prior=await tickets.find({paymentReference:reference}).toArray();if(prior.length)return {rows:prior,mailed:0};
 const tx=await paystack(`/transaction/verify/${encodeURIComponent(reference)}`);
 if(tx.status!=='success'||Number(tx.amount)!==Number(saved.amount)||tx.currency!=='NGN')return {status:400,error:'Payment has not been confirmed.'};
 const unfulfillable=async error=>{await payments.updateOne({reference,status:{$ne:'success'}},{$set:{status:'needs_refund',reason:error,updatedAt:new Date()}});return {status:409,error:`${error} Contact support with your payment reference.`};};
 const e=await events.findOne({_id:new ObjectId(saved.eventId),status:'published'});if(!e)return unfulfillable('Event is no longer available.');
 const tier=(e.ticketTypes||[]).find(t=>t.id===saved.ticketTypeId);if(!tier)return unfulfillable('Ticket type no longer exists.');
 await seedSold(events,tickets,e,saved.eventId,tier.id);
 const buyer=await users.findOne({_id:saved.uid});
 const buyerEmail=saved.buyerEmail||buyer?.email||tx.customer?.email,buyerName=buyer?.name||buyerEmail;
 const attendees=saved.attendees?.length?saved.attendees:[{name:buyerName,email:buyerEmail}];
 try{
  const result=await inTransaction(async session=>{
   // Writing the payment record first makes simultaneous requests collide; the loser retries and sees 'success'.
   const claim=await payments.updateOne({reference,status:{$ne:'success'}},{$set:{status:'success',verifiedAt:new Date(),paystackFee:Number(tx.fees||0)}},{session});
   if(!claim.modifiedCount)return {fresh:false,rows:await tickets.find({paymentReference:reference},{session}).toArray()};
   return {fresh:true,rows:await createTickets(database,session,{e,eventId:saved.eventId,tier,attendees,uid:saved.uid,buyerName,buyerEmail,price:saved.amount/100/attendees.length,extra:{paymentReference:reference,paymentStatus:'success'}})};
  });
  if(result.fresh)await emailSale(database,saved,e,Number(tx.fees||0));
  return {rows:result.rows,mailed:result.fresh?await emailTickets(result.rows,baseUrl):0};
 }catch(err){if(err instanceof SoldOut)return unfulfillable('Not enough tickets remain to fulfil this purchase.');throw err;}
}
async function paystackWebhook(event){
 const secret=process.env.PAYSTACK_SECRET_KEY;if(!secret)return json(500,{error:'Paystack is not configured.'});
 const raw=Buffer.from(event.body||'',event.isBase64Encoded?'base64':'utf8');
 const expected=Buffer.from(createHmac('sha512',secret).update(raw).digest('hex')),given=Buffer.from(String(event.headers['x-paystack-signature']||''));
 if(expected.length!==given.length||!timingSafeEqual(expected,given))return json(401,{error:'Bad signature.'});
 try{
  const payload=JSON.parse(raw.toString('utf8'));
  if(payload.event==='charge.success'){const result=await fulfilPayment(await db(),String(payload.data?.reference||''),baseUrlOf(event));if(result.error)console.error('Webhook not fulfilled',payload.data?.reference,result.error);}
  return json(200,{received:true});
 }catch(err){console.error('Webhook failed',err);return json(500,{error:'Retry later.'});}
}
const EVENT_FIELDS=['title','category','date','time','venue','city','description'];
const textFields=source=>Object.fromEntries(EVENT_FIELDS.filter(k=>typeof source?.[k]==='string').map(k=>[k,source[k].trim().slice(0,k==='description'?5000:200)]));
function cleanEvent(input){
 const out=textFields(input);if(!out.title||!/^\d{4}-\d{2}-\d{2}$/.test(out.date||''))return null;
 const list=Array.isArray(input.ticketTypes)?input.ticketTypes:[];if(!list.length||list.length>20)return null;
 const ticketTypes=list.map((t,i)=>({id:`tier-${i+1}`,name:String(t?.name||'').trim().slice(0,100),price:Number(t?.price),quantity:Number(t?.quantity)}));
 if(ticketTypes.some(t=>!t.name||!Number.isFinite(t.price)||t.price<0||!Number.isInteger(t.quantity)||t.quantity<1))return null;
 const poster=String(input.posterUrl||''),banner=String(input.bannerUrl||'');
 return {...out,ticketTypes,capacity:ticketTypes.reduce((n,t)=>n+t.quantity,0),posterUrl:/^https:\/\/res\.cloudinary\.com\/[^'"()\s\\]+$/.test(poster)?poster:'',posterPublicId:String(input.posterPublicId||'').slice(0,300),bannerUrl:/^https:\/\/res\.cloudinary\.com\/[^'"()\s\\]+$/.test(banner)?banner:'',bannerPublicId:String(input.bannerPublicId||'').slice(0,300)};
}
// Account standing. 'suspended' is read-only; 'blocked' and 'removed' cannot use the account at all.
const STATUS_MESSAGE={suspended:'Your account is suspended. You can view your tickets, but you cannot buy, create or manage anything.',blocked:'Your account has been blocked. Contact support.',removed:'This account has been removed.'};
const SUSPENDED_CAN=['profile','get','list','ticket-token','payment-verify','organizer-tickets','organizer-earnings'];
// Payout bank accounts. Bank prediction runs in the browser using
// Blockroll's nuban-prediction algorithm. Paystack supplies supported bank
// codes, resolves the account name, and creates the organiser subaccount.
let bankCache;
async function bankList(){
 if(!bankCache){
  const all=[];
  for(let page=1;page<=10;page++){
   const rows=await paystack(`/bank?country=nigeria&currency=NGN&perPage=100&page=${page}`);
   all.push(...rows);
   if(rows.length<100)break;
  }
  const seen=new Set();
  bankCache=all
   .filter(b=>b.active!==false)
   .map(b=>({code:String(b.code),name:b.name}))
   .filter(b=>{if(seen.has(b.code))return false;seen.add(b.code);return true;});
 }
 return bankCache;
}
async function resolveAccount(accountNumber,bankCode){
 const banks=await bankList();
 const bank=banks.find(b=>b.code===String(bankCode));
 if(!bank)throw new Error('Choose a bank supported by Paystack.');
 const result=await paystack(`/bank/resolve?account_number=${encodeURIComponent(accountNumber)}&bank_code=${encodeURIComponent(bank.code)}`);
 if(!result?.account_name)throw new Error('Paystack could not verify this account. Check the bank and account number.');
 return {
  bankCode:bank.code,
  bankName:bank.name,
  accountName:String(result.account_name).trim(),
  accountNumber
 };
}
async function bankAction(users,user,action,body){
 const me=await users.findOne({_id:user.id});
 if(!isOrganizer(me))return json(403,{error:'Organizer account required.'});
 if(action==='bank-list')return json(200,{data:await bankList()});

 const accountNumber=String(body.accountNumber||'');
 if(!/^\d{10}$/.test(accountNumber))return json(400,{error:'Enter a 10-digit account number.'});

 const hour=Math.floor(Date.now()/3600000);
 const used=me.bankLookups?.hour===hour?me.bankLookups.count:0;
 if(used>=30)return json(429,{error:'Too many account verifications. Try again in an hour.'});
 await users.updateOne({_id:user.id},{$set:{bankLookups:{hour,count:used+1}}});

 const bankCode=String(body.bankCode||'');
 let verified;
 try{
  verified=await resolveAccount(accountNumber,bankCode);
 }catch(error){
  return json(422,{error:error.message||'We could not verify that account.'});
 }

 if(action==='bank-verify')return json(200,{data:verified});

 const payout={...verified,confirmedAt:new Date()};
 const account=await paystack('/subaccount',{
  business_name:payout.accountName,
  settlement_bank:payout.bankCode,
  bank_code:payout.bankCode,
  account_number:accountNumber,
  percentage_charge:2,
  primary_contact_email:me.email
 });
 payout.subaccountCode=account.subaccount_code;
 await users.updateOne({_id:user.id},{$set:{payout,updatedAt:new Date()}});
 return json(200,{data:payout});
}
// Platform fee in kobo: 2% of the order, NGN 100 for the first ticket and a third of NGN 100 for each extra ticket. The organiser gets the rest, less Paystack's own charge.
const platformFee=(amount,quantity)=>Math.round(amount*0.02+10000+(quantity-1)*10000/3);
const MIN_PAID_KOBO=20000;
// A Paystack subaccount is what lets each payment split straight into the organiser's bank.
async function subaccountFor(users,organiser){
 const p=organiser.payout;if(p.subaccountCode)return p.subaccountCode;
 const d=await paystack('/subaccount',{business_name:p.accountName,settlement_bank:p.bankCode,bank_code:p.bankCode,account_number:p.accountNumber,percentage_charge:2,primary_contact_email:organiser.email});
 await users.updateOne({_id:organiser._id},{$set:{'payout.subaccountCode':d.subaccount_code}});
 return d.subaccount_code;
}
const ADMIN_PAGE=20;
const searchFilter=(q,fields)=>{const text=String(q||'').trim().slice(0,80);if(!text)return {};const $regex=text.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');return {$or:fields.map(f=>({[f]:{$regex,$options:'i'}}))};};
// Every admin action goes through here. The caller has already checked role === 'admin'.
async function adminAction(database,adminId,action,body){
 const users=database.collection('users'),events=database.collection('events'),tickets=database.collection('tickets'),payments=database.collection('paymentReferences');
 if(action==='admin-stats'){
  const [userCount,organizers,eventCount,live,sold,checkedIn,refunds,money]=await Promise.all([users.countDocuments({}),users.countDocuments({role:'organizer'}),events.countDocuments({}),events.countDocuments({status:'published'}),tickets.countDocuments({}),tickets.countDocuments({status:'checked-in'}),payments.countDocuments({status:'needs_refund'}),payments.aggregate([{$match:{status:'success'}},{$group:{_id:null,total:{$sum:'$amount'},fees:{$sum:'$platformFee'}}}]).toArray()]);
  return json(200,{data:{users:userCount,organizers,events:eventCount,live,tickets:sold,checkedIn,refunds,revenue:(money[0]?.total||0)/100,fees:(money[0]?.fees||0)/100}});
 }
 if(action==='admin-list'){
  const types={events:[events,['title','organizerName','city'],['title','organizerName','city','date','status','ticketsSold']],users:[users,['name','email'],['name','email','role','status','createdAt','payout']],payments:[payments,['reference','buyerEmail'],['reference','buyerEmail','amount','quantity','status','reason','createdAt']]};
  if(!Object.hasOwn(types,body.type))return json(400,{error:'Unknown list.'});
  const [col,searchable,shown]=types[body.type],page=Math.max(0,Math.floor(Number(body.page)||0));
  const filter=searchFilter(body.q,searchable);if(body.type==='users'&&body.role==='organizer')filter.role='organizer';
  if(body.type==='users'&&body.role==='attendee')filter.role='attendee';
  if(body.type==='payments')filter.status={$in:['needs_refund','refunded','success']};
  const rows=await col.find(filter).sort({createdAt:-1,_id:-1}).skip(page*ADMIN_PAGE).limit(ADMIN_PAGE+1).toArray();
  return json(200,{data:{rows:rows.slice(0,ADMIN_PAGE).map(r=>({id:String(r._id),...Object.fromEntries(shown.map(k=>[k,r[k]]))})),more:rows.length>ADMIN_PAGE}});
 }
 if(action==='admin-event-status'){
  if(!['published','cancelled'].includes(body.status)||!/^[a-f0-9]{24}$/i.test(String(body.eventId)))return json(400,{error:'Invalid request.'});
  const r=await events.updateOne({_id:new ObjectId(body.eventId)},{$set:{status:body.status,updatedAt:new Date(),moderatedBy:adminId},$unset:{hiddenWithAccount:''}});
  return r.matchedCount?json(200,{data:true}):json(404,{error:'Event not found.'});
 }
 if(action==='admin-user-role'){
  if(!['attendee','organizer'].includes(body.role))return json(400,{error:'Choose attendee or organizer.'});
  if(body.userId===adminId)return json(400,{error:'You cannot change your own role.'});
  const r=await users.updateOne({_id:String(body.userId),role:{$ne:'admin'}},{$set:{role:body.role,updatedAt:new Date(),moderatedBy:adminId}});
  return r.matchedCount?json(200,{data:true}):json(404,{error:'User not found, or is an admin.'});
 }
 if(action==='admin-user-status'){
  const userId=String(body.userId),status=body.status;
  if(!['active','suspended','blocked','removed'].includes(status))return json(400,{error:'Invalid status.'});
  if(userId===adminId)return json(400,{error:'You cannot change your own account.'});
  const set={status,updatedAt:new Date(),moderatedBy:adminId};if(status==='removed')Object.assign(set,{name:'Removed user',email:''});
  // Removed is final, and admin accounts can only be changed in the database.
  const r=await users.updateOne({_id:userId,role:{$ne:'admin'},status:{$ne:'removed'}},{$set:set,...(status==='removed'?{$unset:{payout:''}}:{})});
  if(!r.matchedCount)return json(404,{error:'User not found, already removed, or is an admin.'});
  // Blocking or removing an organiser takes their events off sale; reactivating puts back only those.
  if(status==='blocked'||status==='removed')await events.updateMany({organizerUid:userId,status:'published'},{$set:{status:'cancelled',hiddenWithAccount:true}});
  if(status==='active'||status==='suspended')await events.updateMany({organizerUid:userId,hiddenWithAccount:true},{$set:{status:'published'},$unset:{hiddenWithAccount:''}});
  return json(200,{data:true});
 }
 if(action==='admin-mark-refunded'){
  const r=await payments.updateOne({reference:String(body.reference),status:'needs_refund'},{$set:{status:'refunded',refundedAt:new Date(),moderatedBy:adminId}});
  return r.matchedCount?json(200,{data:true}):json(404,{error:'No refund is waiting for that reference.'});
 }
 return json(400,{error:'Unknown action.'});
}
export async function handler(event){if(event.httpMethod==='OPTIONS')return json(200,{});if(event.httpMethod!=='POST')return json(405,{error:'Method not allowed'});
 if(event.headers['x-paystack-signature'])return paystackWebhook(event);
 try{
 const body=JSON.parse(event.body||'{}'),{action}=body;let user=null;
 const token=(event.headers.authorization||event.headers.Authorization||'').replace(/^Bearer\s+/i,'');
 if(token){
   try{
    const decoded=await firebaseAdminAuth().verifyIdToken(token);
    const email=String(decoded.email||'').trim().toLowerCase();
    const accountUsers=(await db()).collection('users');
    const existing=await accountUsers.findOne({_id:decoded.uid});
    const legacy=email?await accountUsers.findOne({$expr:{$eq:[{$toLower:'$email'},email]}}):null;
    user={id:existing?decoded.uid:(legacy?String(legacy._id):decoded.uid),uid:decoded.uid,email,displayName:decoded.name||email.split('@')[0]||''};
   }catch(error){console.error('Firebase token verification failed:',error.message);return json(401,{error:'Your session expired. Sign in again.'});}
  }
 const database=await db(),users=database.collection('users'),events=database.collection('events'),tickets=database.collection('tickets'),payments=database.collection('paymentReferences');
 const profile=()=>user?users.findOne({_id:user.id}):null;
 if(user){const standing=(await (await db()).collection('users').findOne({_id:user.id}))?.status;if(STATUS_MESSAGE[standing]&&!(standing==='suspended'&&SUSPENDED_CAN.includes(action)))return json(403,{error:STATUS_MESSAGE[standing],code:standing});}
 if(String(action).startsWith('admin-')){if(!user)return json(401,{error:'Sign in required.'});if((await profile())?.role!=='admin')return json(403,{error:'Admin access only.'});return await adminAction(database,user.id,action,body);}
 if(['bank-list','bank-lookup','bank-verify','bank-save'].includes(action)){if(!user)return json(401,{error:'Sign in required.'});return await bankAction(users,user,action,body);}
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
 if(action==='event-draft-save'){if(!user)return json(401,{error:'Sign in required.'});const p=await profile();if(!isOrganizer(p))return json(403,{error:'Organizer account required.'});const e=cleanEvent(body.event||{});if(!e)return json(400,{error:'Add a title, date and at least one valid ticket type to save this draft.'});const now=new Date();let id=body.eventId; if(id){let oid;try{oid=new ObjectId(id);}catch{return json(400,{error:'Invalid draft.'});}const current=await events.findOne({_id:oid,organizerUid:user.id,status:'draft'});if(!current)return json(404,{error:'Draft not found.'});await events.updateOne({_id:oid,organizerUid:user.id},{$set:{...e,status:'draft',updatedAt:now}});}else{const result=await events.insertOne({...e,organizerUid:user.id,organizerName:p.name,status:'draft',ticketsSold:0,ticketTypeSold:{},createdAt:now,updatedAt:now});id=String(result.insertedId);}return json(200,{data:{id:String(id),status:'draft'}});}
 if(action==='bookmark-list'){if(!user)return json(401,{error:'Sign in required.'});const p=await profile();if(isOrganizer(p))return json(403,{error:'Bookmarks are for event goer accounts.'});return json(200,{data:(p.bookmarks||[])});}
 if(action==='bookmark-toggle'){if(!user)return json(401,{error:'Sign in required.'});const p=await profile();if(isOrganizer(p))return json(403,{error:'Organiser accounts cannot bookmark events.'});const id=String(body.eventId||'');let oid;try{oid=new ObjectId(id);}catch{return json(400,{error:'Invalid event.'});}const e=await events.findOne({_id:oid,status:'published'});if(!e)return json(404,{error:'Event not found.'});const current=Array.isArray(p.bookmarks)?p.bookmarks:[],has=current.includes(id),next=has?current.filter(x=>x!==id):[...current.filter(x=>typeof x==='string'),id].slice(-300);await users.updateOne({_id:user.id},{$set:{bookmarks:next,updatedAt:new Date()}});return json(200,{data:{bookmarked:!has,bookmarks:next}});}
 if(action==='event-draft-publish'){if(!user)return json(401,{error:'Sign in required.'});const p=await profile();if(!isOrganizer(p))return json(403,{error:'Organizer account required.'});let oid;try{oid=new ObjectId(String(body.eventId));}catch{return json(400,{error:'Invalid draft.'});}const e=await events.findOne({_id:oid,organizerUid:user.id,status:'draft'});if(!e)return json(404,{error:'Draft not found.'});if((e.ticketTypes||[]).some(t=>Number(t.price)>0)){if(!p.payout)return json(400,{error:'Add your bank account before publishing paid tickets.'});if(e.ticketTypes.some(t=>Number(t.price)>0&&Number(t.price)*100<MIN_PAID_KOBO))return json(400,{error:'Paid tickets must cost at least NGN 200.'});}await events.updateOne({_id:oid,organizerUid:user.id,status:'draft'},{$set:{status:'published',updatedAt:new Date()}});return json(200,{data:{id:String(oid),status:'published'}});}
 if(action==='event-create'){if(!user)return json(401,{error:'Sign in required.'});const p=await profile();if(!isOrganizer(p))return json(403,{error:'Organizer account required.'});const e=cleanEvent(body.event||{});if(!e)return json(400,{error:'Add a title, a date and valid ticket types (price 0 or more, whole quantity of 1 or more).'});if((e.ticketTypes||[]).some(t=>Number(t.price)>0)){if(!p.payout)return json(400,{error:'Add your bank account on your profile before selling paid tickets.'});if(e.ticketTypes.some(t=>Number(t.price)>0&&Number(t.price)*100<MIN_PAID_KOBO))return json(400,{error:'Paid tickets must cost at least NGN 200.'});}const record={...e,organizerUid:user.id,organizerName:p.name,status:'published',ticketsSold:0,ticketTypeSold:{},createdAt:new Date(),updatedAt:new Date()};const result=await events.insertOne(record);return json(200,{data:{id:String(result.insertedId)}});}
 if(action==='event-update'){
  if(!user)return json(401,{error:'Sign in required.'});
  const p=await profile();if(!isOrganizer(p))return json(403,{error:'Organizer account required.'});
  const id=new ObjectId(body.eventId),current=await events.findOne({_id:id,organizerUid:user.id});
  if(!current)return json(404,{error:'Event not found or you do not have access.'});
  const eventDate=new Date(`${String(current.date||'').slice(0,10)}T00:00:00Z`);
  if(!Number.isFinite(eventDate.getTime()))return json(400,{error:'This event has no valid scheduled date.'});
  if(eventDate.getTime()-Date.now()<=7*24*60*60*1000)return json(403,{error:'Event details are locked during the final 7 days before the event.'});
  if(Number(current.editCount||0)>=3)return json(403,{error:'You have used all 3 allowed event edits.'});
  const patch=textFields(body.data);
  if(patch.title===''||(patch.date!==undefined&&!/^\d{4}-\d{2}-\d{2}$/.test(patch.date)))return json(400,{error:'Enter a valid title and date.'});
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
  await seedSold(events,tickets,e,body.eventId,tier.id);
  const fresh=await events.findOne({_id:e._id}),tierSold=Number(fresh.ticketTypeSold?.[tierKey]||0),remainingTier=Math.max(0,Number(tier.quantity||0)-tierSold);
  const capacity=Number(e.capacity||0),remainingOverall=capacity>0?Math.max(0,capacity-Number(fresh.ticketsSold||0)):Infinity;
  const available=Math.min(remainingTier,remainingOverall);
  if(attendees.length>available)return json(409,{error:`Only ${available} ticket${available===1?'':'s'} remain for this ticket type.`});
  const price=Number(tier.price||0);if(action==='ticket-free'&&price!==0)return json(400,{error:'This is not a free ticket.'});if(action==='payment-initialize'&&price<=0)return json(400,{error:'This ticket is free. Reserve it instead.'});
  if(action==='ticket-free'){
   let rows;
   try{rows=await inTransaction(session=>createTickets(database,session,{e,eventId:body.eventId,tier,attendees,uid:user.id,buyerName:buyerProfile?.name||user.email,buyerEmail:user.email,price:0}));}
   catch(err){if(err instanceof SoldOut)return json(409,{error:'Those tickets were just taken. Refresh availability and try again.'});throw err;}
   return json(200,{data:{ticketIds:rows.map(t=>String(t._id)),ticketAccess:accessList(rows),count:rows.length,emailsSent:await emailTickets(rows,baseUrlOf(event))}});
  }
  if(!process.env.PAYSTACK_SECRET_KEY)return json(500,{error:'Paystack is not configured on the server.'});
  const reference=`TR-${user.id.slice(0,8)}-${Date.now()}-${randomBytes(4).toString('hex')}`;const amount=Math.round(price*attendees.length*100);const buyer=await profile();
  if(amount<MIN_PAID_KOBO)return json(400,{error:'The minimum paid order is NGN 200.'});
  const organiser=await users.findOne({_id:e.organizerUid});
  if(!organiser?.payout)return json(409,{error:'The organiser cannot receive payments yet. Please try again later.'});
  const split={subaccount:await subaccountFor(users,organiser),transaction_charge:platformFee(amount,attendees.length),bearer:'subaccount'};
  await payments.insertOne({reference,uid:user.id,eventId:body.eventId,ticketTypeId:tier.id,attendees,quantity:attendees.length,amount,platformFee:split.transaction_charge,organizerUid:e.organizerUid,buyerEmail:user.email,status:'initialized',createdAt:new Date()});
  const data=await paystack('/transaction/initialize',{email:user.email,amount,currency:'NGN',reference,...split,callback_url:`${baseUrlOf(event)}/html/payment-success.html`,metadata:{uid:user.id,eventId:body.eventId,ticketTypeId:tier.id,ticketTypeName:tier.name,eventTitle:e.title,attendees,quantity:attendees.length}});
  return json(200,{data:{authorizationUrl:data.authorization_url,reference}});
 }
 if(action==='payment-verify'){
  if(!user)return json(401,{error:'Sign in to verify payment.'});const reference=String(body.reference||'');if(!reference)return json(400,{error:'Payment reference is missing.'});
  if(!await payments.findOne({reference,uid:user.id}))return json(404,{error:'Payment reference not found for this account.'});
  const result=await fulfilPayment(database,reference,baseUrlOf(event));if(result.error)return json(result.status,{error:result.error});
  const ids=result.rows.map(t=>String(t._id));return json(200,{data:{ticketIds:ids,ticketId:ids[0],ticketAccess:accessList(result.rows),success:true,emailsSent:result.mailed}});
 }
 if(action==='ticket-token'){
  let id;try{id=new ObjectId(String(body.ticketId));}catch{return json(400,{error:'Invalid ticket.'});}const t=await tickets.findOne({_id:id});if(!t)return json(404,{error:'Ticket not found.'});
  const access=String(body.accessKey||'');const authorized=(user&&t.ownerUid===user.id)||(access&&t.accessHash&&sha(access)===t.accessHash);if(!authorized)return json(403,{error:'This ticket link is invalid. Open the ticket from the email sent to its attendee.'});
  if(t.status!=='valid'||t.checkedIn)return json(409,{error:'This ticket has already been checked in or is no longer valid.'});
  let entryCode=t.entryCode;if(!entryCode){entryCode=await uniqueEntryCode(tickets);await tickets.updateOne({_id:id,status:'valid',checkedIn:false,entryCode:{$exists:false}},{$set:{entryCode}});}let qrToken=t.qrToken;if(!qrToken){await tickets.updateOne({_id:id,qrToken:{$exists:false}},{$set:{qrToken:randomBytes(16).toString('hex').toUpperCase()}});qrToken=(await tickets.findOne({_id:id})).qrToken;}return json(200,{data:{qrPayload:`TRQR:${String(t._id)}:${qrToken}`,entryCode,ticket:{id:String(t._id),eventTitle:t.eventTitle,eventDate:t.eventDate,eventVenue:t.eventVenue,ownerName:t.ownerName,ownerEmail:t.ownerEmail,ticketTypeName:t.ticketTypeName}}});
 }
 if(action==='organizer-earnings'){
  if(!user)return json(401,{error:'Sign in required.'});if(!isOrganizer(await profile()))return json(403,{error:'Organizer account required.'});
  const rows=await payments.find({organizerUid:user.id,status:'success'}).toArray(),byEvent={};let total=0;
  // Only split payments carry a platformFee: what is left after both fees went to the organiser's bank.
  for(const p of rows){if(p.platformFee===undefined)continue;const share=p.amount-p.platformFee-(p.paystackFee||0);total+=share;byEvent[p.eventId]=(byEvent[p.eventId]||0)+share;}
  for(const id in byEvent)byEvent[id]/=100;
  return json(200,{data:{total:total/100,byEvent}});
 }
 if(action==='organizer-tickets'){if(!user)return json(401,{error:'Sign in required.'});const p=await profile();if(!isOrganizer(p))return json(403,{error:'Organizer account required.'});const own=await events.find({organizerUid:user.id}).project({_id:1}).toArray();const ids=own.map(x=>String(x._id));if(!ids.length)return json(200,{data:[]});const rows=await tickets.find({eventId:{$in:ids}}).sort({createdAt:-1}).limit(100).toArray();return json(200,{data:rows.map(x=>({...x,id:String(x._id)}))});}
 if(action==='ticket-checkin'){
  if(!user)return json(401,{error:'Sign in required.'});const p=await profile();if(!isOrganizer(p))return json(403,{error:'Organizer account required.'});
  const supplied=String(body.code||'').trim().toUpperCase();let t,consumeFilter;
  const qrMatch=supplied.match(/^TRQR:([A-F0-9]{24}):([A-F0-9]{32})$/);
  if(qrMatch){let qrId;try{qrId=new ObjectId(qrMatch[1]);}catch{return json(409,{error:'This QR code is invalid.'});}t=await tickets.findOne({_id:qrId,qrToken:qrMatch[2],status:'valid',checkedIn:false});consumeFilter={_id:qrId,qrToken:qrMatch[2],status:'valid',checkedIn:false};}
  else if(/^[A-F0-9]{12}$/.test(supplied)){t=await tickets.findOne({entryCode:supplied,status:'valid',checkedIn:false});consumeFilter={_id:t?._id,entryCode:supplied,status:'valid',checkedIn:false};}
  else return json(409,{error:'Enter the 12-character entry code or scan the ticket QR code.'});
  if(!t)return json(409,{error:'That ticket code is invalid or already used.'});const e=await events.findOne({_id:new ObjectId(t.eventId),organizerUid:user.id});if(!e)return json(403,{error:'This ticket is not for one of your events.'});
  const result=await tickets.updateOne(consumeFilter,{$set:{status:'checked-in',checkedIn:true,checkedInAt:new Date()},$unset:{qrTokenExpiresAt:''}});if(!result.modifiedCount)return json(409,{error:'Ticket already used or invalid.'});
  return json(200,{data:{success:true,attendee:t.ownerName||t.ownerEmail,event:t.eventTitle}});
 }
 if(['get','list','update','delete'].includes(action)){const allowed=['users','events','tickets'];if(!allowed.includes(body.collection))return json(400,{error:'Invalid collection.'});if(!user&&!(body.collection==='events'&&(action==='get'||action==='list')))return json(401,{error:'Sign in required.'});const col=database.collection(body.collection);if(action==='get'){let filter={_id:body.collection==='events'||body.collection==='tickets'?new ObjectId(body.id):body.id};if(body.collection==='tickets')filter.ownerUid=user.id;if(body.collection==='users'&&body.id!==user.id)return json(403,{error:'Not allowed.'});if(body.collection==='events'){const e=await col.findOne(filter);if(e&&e.status!=='published'&&e.organizerUid!==user.id)return json(404,{error:'Not found.'});if(!e)return json(200,{data:null});const soldRows=await tickets.aggregate([{$match:{eventId:body.id,status:{$in:['valid','checked-in']}}},{$group:{_id:'$ticketTypeId',count:{$sum:1}}}]).toArray();const sold={...(e.ticketTypeSold||{})};for(const row of soldRows){const key=String(row._id).replace(/[^a-zA-Z0-9_-]/g,'_');if(sold[key]===undefined)sold[key]=row.count;}return json(200,{data:{...e,ticketTypeSold:sold,id:String(e._id)}});}const x=await col.findOne(filter);return json(200,{data:x?{...x,id:String(x._id)}:null});}
 if(action==='list'){let filter={};for(const c of body.clauses||[])if(c.kind==='where'&&c.op==='=='&&['status','organizerUid','ownerUid','category','city'].includes(c.field)&&typeof c.value==='string')filter[c.field]=c.value;if(body.collection==='users')filter._id=user.id;if(body.collection==='tickets')filter.ownerUid=user.id;if(body.collection==='events'&&(!user||filter.organizerUid!==user.id))filter.status='published';let cursor=col.find(filter);const sort=(body.clauses||[]).find(c=>c.kind==='orderBy');if(sort)cursor=cursor.sort({[sort.field]:sort.direction==='desc'?-1:1});const lim=(body.clauses||[]).find(c=>c.kind==='limit');if(lim)cursor=cursor.limit(Math.min(Number(lim.value)||60,100));const rows=await cursor.toArray();return json(200,{data:rows.map(x=>({...x,id:String(x._id)}))});}
 if(action==='update'){if(body.collection!=='users'||body.id!==user.id)return json(403,{error:'Not allowed.'});const name=String(body.data?.name||'').trim().slice(0,100);if(!name)return json(400,{error:'Enter a valid name.'});await col.updateOne({_id:user.id},{$set:{name,updatedAt:new Date()}});return json(200,{data:true});}
 return json(403,{error:'Not allowed.'});}
 return json(400,{error:'Unknown action.'});
 }catch(err){console.error(err);return json(500,{error:err.message||'Server error'});}}
