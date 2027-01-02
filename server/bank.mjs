import { json, paystack, isOrganizer } from './core.mjs';
// Payout bank accounts. Bank prediction runs in the browser using
// Blockroll's nuban-prediction algorithm. Paystack supplies supported bank
// codes, resolves the account name, and creates the organiser subaccount.
let bankCache;
export async function bankList() {
  if (!bankCache) {
    const all = [];
    for (let page = 1; page <= 10; page++) {
      const rows = await paystack(`/bank?country=nigeria&currency=NGN&perPage=100&page=${page}`);
      all.push(...rows);
      if (rows.length < 100) break;
    }
    const seen = new Set();
    bankCache = all
      .filter(b => b.active !== false)
      .map(b => ({ code: String(b.code), name: b.name }))
      .filter(b => {
        if (seen.has(b.code)) return false;
        seen.add(b.code);
        return true;
      });
  }
  return bankCache;
}
export async function resolveAccount(accountNumber, bankCode) {
  const banks = await bankList();
  const bank = banks.find(b => b.code === String(bankCode));
  if (!bank) throw new Error('Choose a bank supported by Paystack.');
  const result = await paystack(
    `/bank/resolve?account_number=${encodeURIComponent(accountNumber)}&bank_code=${encodeURIComponent(bank.code)}`
  );
  if (!result?.account_name)
    throw new Error('Paystack could not verify this account. Check the bank and account number.');
  return {
    bankCode: bank.code,
    bankName: bank.name,
    accountName: String(result.account_name).trim(),
    accountNumber
  };
}
export async function bankAction(users, user, action, body) {
  const me = await users.findOne({ _id: user.id });
  if (!isOrganizer(me)) return json(403, { error: 'Organizer account required.' });
  if (action === 'bank-list') return json(200, { data: await bankList() });

  const accountNumber = String(body.accountNumber || '');
  if (!/^\d{10}$/.test(accountNumber)) return json(400, { error: 'Enter a 10-digit account number.' });

  const hour = Math.floor(Date.now() / 3600000);
  const used = me.bankLookups?.hour === hour ? me.bankLookups.count : 0;
  if (used >= 30) return json(429, { error: 'Too many account verifications. Try again in an hour.' });
  await users.updateOne({ _id: user.id }, { $set: { bankLookups: { hour, count: used + 1 } } });

  const bankCode = String(body.bankCode || '');
  let verified;
  try {
    verified = await resolveAccount(accountNumber, bankCode);
  } catch (error) {
    return json(422, { error: error.message || 'We could not verify that account.' });
  }

  if (action === 'bank-verify') return json(200, { data: verified });

  const payout = { ...verified, confirmedAt: new Date() };
  const account = await paystack('/subaccount', {
    business_name: payout.accountName,
    settlement_bank: payout.bankCode,
    bank_code: payout.bankCode,
    account_number: accountNumber,
    percentage_charge: 2,
    primary_contact_email: me.email
  });
  payout.subaccountCode = account.subaccount_code;
  await users.updateOne({ _id: user.id }, { $set: { payout, updatedAt: new Date() } });
  return json(200, { data: payout });
}
