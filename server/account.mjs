import { json, isOrganizer } from './core.mjs';
import { ObjectId } from 'mongodb';
export async function accountActions(ctx) {
  const { action, body, user, users, events, profile } = ctx;
  if (action === 'profile') {
    if (!user) return json(401, { error: 'Sign in required.' });
    return json(200, { data: await profile() });
  }
  if (action === 'profile-upsert') {
    if (!user) return json(401, { error: 'Sign in required.' });
    const p = {
      _id: user.id,
      uid: user.id,
      email: user.email,
      name: String(body.name || user.email?.split('@')[0] || 'TicketR user').slice(0, 100),
      role: 'attendee',
      createdAt: new Date()
    };
    await users.updateOne({ _id: user.id }, { $setOnInsert: p }, { upsert: true });
    return json(200, { data: await profile() });
  }
  if (action === 'onboard') {
    if (!user) return json(401, { error: 'Sign in required.' });
    if (!['attendee', 'organizer'].includes(body.role) || !String(body.name || '').trim())
      return json(400, { error: 'Enter your name and choose an account type.' });
    const existing = await profile();
    if (existing?.setupComplete === true)
      return json(409, { error: 'Your account is already set up. Account roles cannot be changed here.' });
    const values = {
      email: user.email,
      name: String(body.name).trim().slice(0, 100),
      role: body.role,
      setupComplete: true,
      updatedAt: new Date()
    };
    if (existing) await users.updateOne({ _id: user.id }, { $set: values });
    else await users.insertOne({ _id: user.id, uid: user.id, ...values, createdAt: new Date() });
    return json(200, { data: await profile() });
  }
  if (action === 'profile-update') {
    if (!user) return json(401, { error: 'Sign in required.' });
    const name = String(body.data?.name || '').trim();
    if (!name || name.length > 100) return json(400, { error: 'Enter a valid name.' });
    const existing = await profile();
    if (!existing) return json(409, { error: 'Complete account setup before editing your profile.' });
    await users.updateOne({ _id: user.id }, { $set: { name, updatedAt: new Date() } });
    return json(200, { data: await profile() });
  }
  if (action === 'bookmark-list') {
    if (!user) return json(401, { error: 'Sign in required.' });
    const p = await profile();
    if (isOrganizer(p)) return json(403, { error: 'Bookmarks are for event goer accounts.' });
    return json(200, { data: p.bookmarks || [] });
  }
  if (action === 'bookmark-toggle') {
    if (!user) return json(401, { error: 'Sign in required.' });
    const p = await profile();
    if (isOrganizer(p)) return json(403, { error: 'Organiser accounts cannot bookmark events.' });
    const id = String(body.eventId || '');
    let oid;
    try {
      oid = new ObjectId(id);
    } catch {
      return json(400, { error: 'Invalid event.' });
    }
    const e = await events.findOne({ _id: oid, status: 'published' });
    if (!e) return json(404, { error: 'Event not found.' });
    const current = Array.isArray(p.bookmarks) ? p.bookmarks : [],
      has = current.includes(id),
      next = has
        ? current.filter(x => x !== id)
        : [...current.filter(x => typeof x === 'string'), id].slice(-300);
    await users.updateOne({ _id: user.id }, { $set: { bookmarks: next, updatedAt: new Date() } });
    return json(200, { data: { bookmarked: !has, bookmarks: next } });
  }
}
