import { ObjectId } from 'mongodb';
import { randomBytes, createHmac, timingSafeEqual } from 'node:crypto';
import { db, json, paystack, isOrganizer, baseUrlOf } from './core.mjs';
import { emailSale, emailTickets } from './mail.mjs';
import { SoldOut, seedSold, createTickets, inTransaction, accessList } from './tickets.mjs';
import { checkDiscount } from './discounts.mjs';
// Platform fee in kobo: 2% of the order, NGN 100 for the first ticket and a third of NGN 100 for each extra ticket. The organiser gets the rest, less Paystack's own charge.
export const platformFee = (amount, quantity) =>
  Math.round(amount * 0.02 + 10000 + ((quantity - 1) * 10000) / 3);
export const MIN_PAID_KOBO = 20000;
// Paystack's local rate, used only to refuse orders that could not cover the fees.
export const paystackEstimate = amount =>
  Math.min(200000, Math.ceil(amount * 0.015) + (amount >= 250000 ? 10000 : 0));
// A Paystack subaccount is what lets each payment split straight into the organiser's bank.
export async function subaccountFor(users, organiser) {
  const p = organiser.payout;
  if (p.subaccountCode) return p.subaccountCode;
  const d = await paystack('/subaccount', {
    business_name: p.accountName,
    settlement_bank: p.bankCode,
    bank_code: p.bankCode,
    account_number: p.accountNumber,
    percentage_charge: 2,
    primary_contact_email: organiser.email
  });
  await users.updateOne({ _id: organiser._id }, { $set: { 'payout.subaccountCode': d.subaccount_code } });
  return d.subaccount_code;
}
// Used by both the browser return and the Paystack webhook. Safe to call any number of times.
export async function fulfilPayment(database, reference, baseUrl) {
  const payments = database.collection('paymentReferences'),
    tickets = database.collection('tickets'),
    events = database.collection('events'),
    users = database.collection('users');
  const saved = await payments.findOne({ reference });
  if (!saved) return { status: 404, error: 'Payment reference not found.' };
  const prior = await tickets.find({ paymentReference: reference }).toArray();
  if (prior.length) return { rows: prior, mailed: 0 };
  const tx = await paystack(`/transaction/verify/${encodeURIComponent(reference)}`);
  if (tx.status !== 'success' || Number(tx.amount) !== Number(saved.amount) || tx.currency !== 'NGN')
    return { status: 400, error: 'Payment has not been confirmed.' };
  const unfulfillable = async error => {
    await payments.updateOne(
      { reference, status: { $ne: 'success' } },
      { $set: { status: 'needs_refund', reason: error, updatedAt: new Date() } }
    );
    return { status: 409, error: `${error} Email useticketr@gmail.com with your payment reference.` };
  };
  const e = await events.findOne({ _id: new ObjectId(saved.eventId), status: 'published' });
  if (!e) return unfulfillable('Event is no longer available.');
  const tier = (e.ticketTypes || []).find(t => t.id === saved.ticketTypeId);
  if (!tier) return unfulfillable('Ticket type no longer exists.');
  await seedSold(events, tickets, e, saved.eventId, tier.id);
  const buyer = await users.findOne({ _id: saved.uid });
  const buyerEmail = saved.buyerEmail || buyer?.email || tx.customer?.email,
    buyerName = buyer?.name || buyerEmail;
  const attendees = saved.attendees?.length ? saved.attendees : [{ name: buyerName, email: buyerEmail }];
  try {
    const result = await inTransaction(async session => {
      // Writing the payment record first makes simultaneous requests collide; the loser retries and sees 'success'.
      const claim = await payments.updateOne(
        { reference, status: { $ne: 'success' } },
        { $set: { status: 'success', verifiedAt: new Date(), paystackFee: Number(tx.fees || 0) } },
        { session }
      );
      if (!claim.modifiedCount)
        return {
          fresh: false,
          rows: await tickets.find({ paymentReference: reference }, { session }).toArray()
        };
      return {
        fresh: true,
        rows: await createTickets(database, session, {
          e,
          eventId: saved.eventId,
          tier,
          attendees,
          uid: saved.uid,
          buyerName,
          buyerEmail,
          price: saved.amount / 100 / attendees.length,
          extra: { paymentReference: reference, paymentStatus: 'success' }
        })
      };
    });
    if (result.fresh) await emailSale(database, saved, e, Number(tx.fees || 0));
    return { rows: result.rows, mailed: result.fresh ? await emailTickets(result.rows, baseUrl) : 0 };
  } catch (err) {
    if (err instanceof SoldOut) return unfulfillable('Not enough tickets remain to fulfil this purchase.');
    throw err;
  }
}
export async function paystackWebhook(event) {
  const secret = process.env.PAYSTACK_SECRET_KEY;
  if (!secret) return json(500, { error: 'Paystack is not configured.' });
  const raw = Buffer.from(event.body || '', event.isBase64Encoded ? 'base64' : 'utf8');
  const expected = Buffer.from(createHmac('sha512', secret).update(raw).digest('hex')),
    given = Buffer.from(String(event.headers['x-paystack-signature'] || ''));
  if (expected.length !== given.length || !timingSafeEqual(expected, given))
    return json(401, { error: 'Bad signature.' });
  try {
    const payload = JSON.parse(raw.toString('utf8'));
    if (payload.event === 'charge.success') {
      const result = await fulfilPayment(await db(), String(payload.data?.reference || ''), baseUrlOf(event));
      if (result.error) console.error('Webhook not fulfilled', payload.data?.reference, result.error);
    }
    return json(200, { received: true });
  } catch (err) {
    console.error('Webhook failed', err);
    return json(500, { error: 'Retry later.' });
  }
}
export async function paymentActions(ctx) {
  const { action, body, user, database, users, events, tickets, payments, profile, event } = ctx;
  if (action === 'ticket-free' || action === 'payment-initialize') {
    if (!user) return json(401, { error: 'Sign in to continue.' });
    const buyerProfile = await profile();
    if (isOrganizer(buyerProfile))
      return json(403, {
        error: 'Organiser accounts cannot purchase tickets. Use an attendee account to buy tickets.'
      });
    const e = await events.findOne({ _id: new ObjectId(body.eventId), status: 'published' });
    if (!e) return json(404, { error: 'Event unavailable.' });
    const tier = (e.ticketTypes || []).find(t => t.id === body.ticketTypeId);
    if (!tier) return json(400, { error: 'Choose a valid ticket type.' });
    const attendees = Array.isArray(body.attendees) ? body.attendees : [];
    if (!attendees.length || attendees.length > 20)
      return json(400, { error: 'Add between 1 and 20 attendee details.' });
    for (const a of attendees) {
      if (!String(a.name || '').trim() || !/^\S+@\S+\.\S+$/.test(String(a.email || '').trim()))
        return json(400, { error: 'Every ticket needs an attendee name and valid email.' });
    }
    const tierKey = String(tier.id).replace(/[^a-zA-Z0-9_-]/g, '_');
    await seedSold(events, tickets, e, body.eventId, tier.id);
    const fresh = await events.findOne({ _id: e._id }),
      tierSold = Number(fresh.ticketTypeSold?.[tierKey] || 0),
      remainingTier = Math.max(0, Number(tier.quantity || 0) - tierSold);
    const capacity = Number(e.capacity || 0),
      remainingOverall = capacity > 0 ? Math.max(0, capacity - Number(fresh.ticketsSold || 0)) : Infinity;
    const available = Math.min(remainingTier, remainingOverall);
    if (attendees.length > available)
      return json(409, {
        error: `Only ${available} ticket${available === 1 ? '' : 's'} remain for this ticket type.`
      });
    const price = Number(tier.price || 0);
    if (action === 'ticket-free' && price !== 0) return json(400, { error: 'This is not a free ticket.' });
    if (action === 'payment-initialize' && price <= 0)
      return json(400, { error: 'This ticket is free. Reserve it instead.' });
    if (action === 'ticket-free') {
      let rows;
      try {
        rows = await inTransaction(session =>
          createTickets(database, session, {
            e,
            eventId: body.eventId,
            tier,
            attendees,
            uid: user.id,
            buyerName: buyerProfile?.name || user.email,
            buyerEmail: user.email,
            price: 0
          })
        );
      } catch (err) {
        if (err instanceof SoldOut)
          return json(409, { error: 'Those tickets were just taken. Refresh availability and try again.' });
        throw err;
      }
      return json(200, {
        data: {
          ticketIds: rows.map(t => String(t._id)),
          ticketAccess: accessList(rows),
          count: rows.length,
          emailsSent: await emailTickets(rows, baseUrlOf(event))
        }
      });
    }
    if (!process.env.PAYSTACK_SECRET_KEY)
      return json(500, { error: 'Paystack is not configured on the server.' });
    const reference = `TR-${user.id.slice(0, 8)}-${Date.now()}-${randomBytes(4).toString('hex')}`;
    const gross = Math.round(price * attendees.length * 100);
    // The discount comes off first; ticketR's fee is worked out on what the buyer actually pays.
    let discount = null;
    if (body.discountCode) {
      const checked = await checkDiscount(database, user.id, body.eventId, body.discountCode);
      if (checked.error) return json(checked.status, { error: checked.error });
      discount = checked.discount;
    }
    const amount = discount ? Math.round((gross * (100 - discount.percent)) / 100) : gross;
    if (amount < MIN_PAID_KOBO)
      return json(400, {
        error: discount
          ? 'After the discount, the order must be at least NGN 200.'
          : 'The minimum paid order is NGN 200.'
      });
    // Both fees come out of the organiser's share, so they must be smaller than the payment.
    if (platformFee(amount, attendees.length) + paystackEstimate(amount) >= amount)
      return json(400, { error: 'This order is too small for that many tickets. Buy fewer at a time.' });
    const organiser = await users.findOne({ _id: e.organizerUid });
    if (!organiser?.payout)
      return json(409, { error: 'The organiser cannot receive payments yet. Please try again later.' });
    const split = {
      subaccount: await subaccountFor(users, organiser),
      transaction_charge: platformFee(amount, attendees.length),
      bearer: 'subaccount'
    };
    await payments.insertOne({
      reference,
      uid: user.id,
      eventId: body.eventId,
      ticketTypeId: tier.id,
      attendees,
      quantity: attendees.length,
      amount,
      platformFee: split.transaction_charge,
      organizerUid: e.organizerUid,
      buyerEmail: user.email,
      ...(discount ? { discountCode: discount.code, discountPercent: discount.percent } : {}),
      status: 'initialized',
      createdAt: new Date()
    });
    const data = await paystack('/transaction/initialize', {
      email: user.email,
      amount,
      currency: 'NGN',
      reference,
      ...split,
      callback_url: `${baseUrlOf(event)}/html/payment-success.html`,
      metadata: {
        uid: user.id,
        eventId: body.eventId,
        ticketTypeId: tier.id,
        ticketTypeName: tier.name,
        eventTitle: e.title,
        attendees,
        quantity: attendees.length
      }
    });
    return json(200, { data: { authorizationUrl: data.authorization_url, reference } });
  }
  if (action === 'payment-verify') {
    if (!user) return json(401, { error: 'Sign in to verify payment.' });
    const reference = String(body.reference || '');
    if (!reference) return json(400, { error: 'Payment reference is missing.' });
    if (!(await payments.findOne({ reference, uid: user.id })))
      return json(404, { error: 'Payment reference not found for this account.' });
    const result = await fulfilPayment(database, reference, baseUrlOf(event));
    if (result.error) return json(result.status, { error: result.error });
    const ids = result.rows.map(t => String(t._id));
    return json(200, {
      data: {
        ticketIds: ids,
        ticketId: ids[0],
        ticketAccess: accessList(result.rows),
        success: true,
        emailsSent: result.mailed
      }
    });
  }
  if (action === 'organizer-earnings') {
    if (!user) return json(401, { error: 'Sign in required.' });
    if (!isOrganizer(await profile())) return json(403, { error: 'Organizer account required.' });
    const rows = await payments.find({ organizerUid: user.id, status: 'success' }).toArray(),
      byEvent = {};
    let total = 0;
    // Only split payments carry a platformFee: what is left after both fees went to the organiser's bank.
    for (const p of rows) {
      if (p.platformFee === undefined) continue;
      const share = p.amount - p.platformFee - (p.paystackFee || 0);
      total += share;
      byEvent[p.eventId] = (byEvent[p.eventId] || 0) + share;
    }
    for (const id in byEvent) byEvent[id] /= 100;
    return json(200, { data: { total: total / 100, byEvent } });
  }
}
