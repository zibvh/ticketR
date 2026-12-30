import { auth, onAuthStateChanged, apiRequest } from './firebase.js';
const $ = s => document.querySelector(s);
const el = (tag, text) => { const n = document.createElement(tag); n.textContent = text; return n; };
const input=$('#account-number'),status=$('#payout-status'),matches=$('#payout-matches'),confirmButton=$('#payout-confirm');
let candidates=[],verified=null,latest=0,selectedBankCode='';
const verifyButton=el('button','Check account');
verifyButton.type='button';verifyButton.className='button button-primary hidden';verifyButton.id='payout-verify';
confirmButton.before(verifyButton);
function showSaved(p){const box=$('#payout-saved');box.replaceChildren(el('strong',p.accountName),el('span',p.bankName),el('span',p.accountNumber));box.classList.remove('hidden');}
function reset(){candidates=[];verified=null;selectedBankCode='';matches.replaceChildren();verifyButton.classList.add('hidden');confirmButton.classList.add('hidden');}
function showCandidates(rows){
 candidates=rows;matches.replaceChildren();
 if(!rows.length){status.textContent='No matching banks found for that account number. Check the number and try again.';return;}
 const heading=el('p','Select your bank:');heading.className='muted';matches.append(heading);
 rows.forEach((bank,index)=>{
  const label=document.createElement('label'),radio=document.createElement('input'),text=document.createElement('span');
  label.className='payout-match';radio.type='radio';radio.name='match';radio.value=bank.bankCode;
  if(index===0){radio.checked=true;selectedBankCode=bank.bankCode;}
  text.append(el('strong',bank.bankName),el('small',`Bank code · ${bank.bankCode}`));
  label.append(radio,text);matches.append(label);
  radio.addEventListener('change',()=>{selectedBankCode=radio.value;verified=null;confirmButton.classList.add('hidden');verifyButton.classList.remove('hidden');});
 });
 verifyButton.classList.remove('hidden');
 status.textContent=`We found ${rows.length} possible ${rows.length===1?'bank':'banks'}. Choose the bank that holds this account.`;
}
async function lookup(){
 const mine=++latest;reset();if(input.value.length!==10)return;
 status.textContent='Checking which banks could match this account number…';
 try{const data=await apiRequest('bank-lookup',{accountNumber:input.value});if(mine!==latest)return;showCandidates(data.matches||[]);}
 catch(err){if(mine===latest)status.textContent=err.message;}
}
verifyButton.addEventListener('click',async()=>{
 if(!selectedBankCode){status.textContent='Choose your bank first.';return;}
 verifyButton.disabled=true;status.textContent='Verifying the account with your selected bank…';
 try{
  verified=await apiRequest('bank-verify',{accountNumber:input.value,bankCode:selectedBankCode});
  status.textContent=`Account found: ${verified.accountName}. Confirm that this is your account.`;
  confirmButton.classList.remove('hidden');verifyButton.classList.add('hidden');
  matches.querySelectorAll('.payout-match').forEach(node=>node.classList.toggle('selected',node.querySelector('input')?.value===selectedBankCode));
 }catch(err){verified=null;status.textContent=err.message;confirmButton.classList.add('hidden');}
 finally{verifyButton.disabled=false;}
});
input.addEventListener('input',()=>{
 input.value=input.value.replace(/\D/g,'').slice(0,10);
 if(input.value.length===10)lookup();
 else{latest++;reset();status.textContent='Enter your 10-digit account number. We’ll narrow down the possible banks for you.';}
});
$('#payout-form').addEventListener('submit',async ev=>{
 ev.preventDefault();if(!verified||!selectedBankCode){status.textContent='Select your bank and verify the account first.';return;}
 confirmButton.disabled=true;
 try{
  showSaved(await apiRequest('bank-save',{accountNumber:input.value,bankCode:selectedBankCode}));
  input.value='';reset();status.textContent='Bank account saved.';
  if(new URLSearchParams(location.search).has('onboarding'))setTimeout(()=>location.replace('dashboard.html'),900);
 }catch(err){status.textContent=err.message;}
 finally{confirmButton.disabled=false;}
});
let started=false;
onAuthStateChanged(auth,async user=>{
 if(started||!user)return;started=true;
 const profile=await apiRequest('profile').catch(()=>null);
 if(profile?.role!=='organizer'){location.replace('dashboard.html');return;}
 if(profile.payout)showSaved(profile.payout);
 $('#payout').classList.remove('hidden');
 if(new URLSearchParams(location.search).has('onboarding'))$('#payout-onboarding-note')?.classList.remove('hidden');
 status.textContent='Enter your 10-digit account number. We’ll narrow down the possible banks for you.';
});
