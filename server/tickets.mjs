import { ObjectId } from 'mongodb';
import { randomBytes, createHash, createHmac } from 'node:crypto';
import { client } from './core.mjs';
export const sha = value => createHash('sha256').update(value).digest('hex');
export async function uniqueEntryCode(tickets) {
  let code;
  do {
    code = randomBytes(6).toString('hex').toUpperCase();
  } while (await tickets.findOne({ entryCode: code }));
  return code;
}
export const tierKeyOf = id => String(id).replace(/[^a-zA-Z0-9_-]/g, '_');
// Derived from the ticket id, so the same private link can be rebuilt on any later request.
export const accessKeyFor = id =>
  createHmac(
    'sha256',
    process.env.TICKET_ACCESS_SECRET || process.env.PAYSTACK_SECRET_KEY || process.env.MONGODB_URI
  )
    .update(`ticket:${id}`)
    .digest('hex')
    .slice(0, 48);
export const accessList = rows =>
  rows.map(t => ({
    id: String(t._id),
    accessKey: accessKeyFor(String(t._id)),
    ownerName: t.ownerName,
    ownerEmail: t.ownerEmail
  }));
export class SoldOut extends Error {}
export async function seedSold(events, tickets, e, eventId, tierId) {
  const key = tierKeyOf(tierId);
  if (e.ticketTypeSold?.[key] !== undefined) return;
  const sold = await tickets.countDocuments({
    eventId,
    ticketTypeId: tierId,
    status: { $in: ['valid', 'checked-in'] }
  });
  await events.updateOne(
    { _id: e._id, [`ticketTypeSold.${key}`]: { $exists: false } },
    { $set: { [`ticketTypeSold.${key}`]: sold } }
  );
}
// Runs inside a transaction: stock is reserved and tickets are written together, or not at all.
export async function createTickets(
  database,
  session,
  { e, eventId, tier, attendees, uid, buyerName, buyerEmail, price, extra = {} }
) {
  const events = database.collection('events'),
    tickets = database.collection('tickets');
  const key = tierKeyOf(tier.id),
    n = attendees.length,
    capacity = Number(e.capacity || 0);
  const reserved = await events.findOneAndUpdate(
    {
      _id: e._id,
      status: 'published',
      ...(capacity > 0 ? { ticketsSold: { $lte: capacity - n } } : {}),
      [`ticketTypeSold.${key}`]: { $lte: Number(tier.quantity || 0) - n }
    },
    { $inc: { ticketsSold: n, [`ticketTypeSold.${key}`]: n } },
    { returnDocument: 'after', session }
  );
  if (!reserved) throw new SoldOut('Not enough tickets remain.');
  const docs = [];
  for (const a of attendees) {
    const _id = new ObjectId();
    docs.push({
      _id,
      eventId,
      eventTitle: e.title,
      eventDate: e.date,
      eventVenue: e.venue,
      ownerUid: uid,
      ownerName: String(a.name || 'Attendee')
        .trim()
        .slice(0, 100),
      ownerEmail: String(a.email).trim().toLowerCase(),
      buyerName,
      buyerEmail,
      ticketTypeId: tier.id,
      ticketTypeName: tier.name,
      price,
      status: 'valid',
      checkedIn: false,
      entryCode: await uniqueEntryCode(tickets),
      accessHash: sha(accessKeyFor(String(_id))),
      createdAt: new Date(),
      ...extra
    });
  }
  await tickets.insertMany(docs, { session });
  return docs;
}
export async function inTransaction(work) {
  const session = (await client()).startSession();
  try {
    let out;
    await session.withTransaction(async () => {
      out = await work(session);
    });
    return out;
  } finally {
    await session.endSession();
  }
}
