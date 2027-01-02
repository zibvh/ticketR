import { ObjectId } from 'mongodb';
import { json, isOrganizer } from './core.mjs';

const CODE = /^[A-Z0-9]{3,20}$/;
const DAY = 24 * 60 * 60 * 1000;
export const normaliseCode = value =>
  String(value || '')
    .trim()
    .toUpperCase();

// Used by the buyer's "Apply" button and again at checkout. Wrong guesses are limited per hour.
export async function checkDiscount(database, userId, eventId, rawCode) {
  const users = database.collection('users');
  const me = await users.findOne({ _id: userId });
  const hour = Math.floor(Date.now() / 3600000);
  const misses = me?.discountMisses?.hour === hour ? me.discountMisses.count : 0;
  if (misses >= 20) return { status: 429, error: 'Too many wrong codes. Try again in an hour.' };
  const code = normaliseCode(rawCode);
  const found = CODE.test(code)
    ? await database.collection('discounts').findOne({ eventId: String(eventId), code })
    : null;
  if (!found || found.expiresAt <= new Date()) {
    await users.updateOne({ _id: userId }, { $set: { discountMisses: { hour, count: misses + 1 } } });
    return { status: 400, error: 'That discount code is not valid or has expired.' };
  }
  return { discount: { code, percent: found.percent } };
}

export async function discountActions({ action, body, user, database, events, profile }) {
  if (!action?.startsWith('discount-')) return;
  if (!user) return json(401, { error: 'Sign in required.' });

  if (action === 'discount-check') {
    const checked = await checkDiscount(database, user.id, body.eventId, body.code);
    return checked.error
      ? json(checked.status, { error: checked.error })
      : json(200, { data: checked.discount });
  }

  if (!isOrganizer(await profile())) return json(403, { error: 'Organizer account required.' });
  const eventId = String(body.eventId || '');
  const owned =
    /^[a-f0-9]{24}$/i.test(eventId) &&
    (await events.findOne({ _id: new ObjectId(eventId), organizerUid: user.id }));
  if (!owned) return json(404, { error: 'Event not found or you do not have access.' });
  const discounts = database.collection('discounts');

  if (action === 'discount-list') {
    const rows = await discounts.find({ eventId }).sort({ createdAt: -1 }).limit(50).toArray();
    return json(200, { data: rows.map(({ code, percent, expiresAt }) => ({ code, percent, expiresAt })) });
  }
  const code = normaliseCode(body.code);
  if (action === 'discount-delete') {
    await discounts.deleteOne({ eventId, code });
    return json(200, { data: true });
  }
  if (action === 'discount-create') {
    const percent = Number(body.percent),
      days = Number(body.days);
    if (!CODE.test(code)) return json(400, { error: 'Use 3 to 20 letters and numbers, with no spaces.' });
    if (!Number.isInteger(percent) || percent < 1 || percent > 90)
      return json(400, { error: 'Discount must be from 1% to 90%.' });
    if (!Number.isInteger(days) || days < 2 || days > 60)
      return json(400, { error: 'A code can last from 2 days to 60 days.' });
    const existing = await discounts.findOne({ eventId, code });
    if (existing && existing.expiresAt > new Date())
      return json(409, { error: 'That code is already active for this event.' });
    if (existing) await discounts.deleteOne({ eventId, code });
    if ((await discounts.countDocuments({ eventId })) >= 20)
      return json(400, { error: 'An event can have up to 20 codes. Delete one first.' });
    const createdAt = new Date();
    const row = {
      eventId,
      organizerUid: user.id,
      code,
      percent,
      createdAt,
      expiresAt: new Date(createdAt.getTime() + days * DAY)
    };
    await discounts.insertOne(row);
    return json(200, { data: { code, percent, expiresAt: row.expiresAt } });
  }
  return json(400, { error: 'Unknown action.' });
}
