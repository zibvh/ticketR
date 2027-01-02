import { ObjectId } from 'mongodb';
import { v2 as cloudinary } from 'cloudinary';
import { json, isOrganizer } from './core.mjs';
import { MIN_PAID_KOBO } from './payments.mjs';
const EVENT_FIELDS = ['title', 'category', 'date', 'time', 'venue', 'city', 'description'];
const textFields = source =>
  Object.fromEntries(
    EVENT_FIELDS.filter(k => typeof source?.[k] === 'string').map(k => [
      k,
      source[k].trim().slice(0, k === 'description' ? 5000 : 200)
    ])
  );
function cleanEvent(input) {
  const out = textFields(input);
  if (!out.title || !/^\d{4}-\d{2}-\d{2}$/.test(out.date || '')) return null;
  const list = Array.isArray(input.ticketTypes) ? input.ticketTypes : [];
  if (!list.length || list.length > 20) return null;
  const ticketTypes = list.map((t, i) => ({
    id: `tier-${i + 1}`,
    name: String(t?.name || '')
      .trim()
      .slice(0, 100),
    price: Number(t?.price),
    quantity: Number(t?.quantity)
  }));
  if (
    ticketTypes.some(
      t =>
        !t.name || !Number.isFinite(t.price) || t.price < 0 || !Number.isInteger(t.quantity) || t.quantity < 1
    )
  )
    return null;
  const poster = String(input.posterUrl || ''),
    banner = String(input.bannerUrl || '');
  return {
    ...out,
    ticketTypes,
    capacity: ticketTypes.reduce((n, t) => n + t.quantity, 0),
    posterUrl: /^https:\/\/res\.cloudinary\.com\/[^'"()\s\\]+$/.test(poster) ? poster : '',
    posterPublicId: String(input.posterPublicId || '').slice(0, 300),
    bannerUrl: /^https:\/\/res\.cloudinary\.com\/[^'"()\s\\]+$/.test(banner) ? banner : '',
    bannerPublicId: String(input.bannerPublicId || '').slice(0, 300)
  };
}
export async function eventActions(ctx) {
  const { action, body, user, events, profile } = ctx;
  if (action === 'cloudinary-sign') {
    if (!user) return json(401, { error: 'Sign in required.' });
    const p = await profile();
    if (!isOrganizer(p)) return json(403, { error: 'Organizer account required.' });
    cloudinary.config({
      cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
      api_key: process.env.CLOUDINARY_API_KEY,
      api_secret: process.env.CLOUDINARY_API_SECRET
    });
    const timestamp = Math.round(Date.now() / 1000),
      folder = `ticketr/events/${user.id}`;
    return json(200, {
      data: {
        cloudName: process.env.CLOUDINARY_CLOUD_NAME,
        apiKey: process.env.CLOUDINARY_API_KEY,
        timestamp,
        folder,
        signature: cloudinary.utils.api_sign_request({ folder, timestamp }, process.env.CLOUDINARY_API_SECRET)
      }
    });
  }
  if (action === 'event-draft-save') {
    if (!user) return json(401, { error: 'Sign in required.' });
    const p = await profile();
    if (!isOrganizer(p)) return json(403, { error: 'Organizer account required.' });
    const e = cleanEvent(body.event || {});
    if (!e)
      return json(400, { error: 'Add a title, date and at least one valid ticket type to save this draft.' });
    const now = new Date();
    let id = body.eventId;
    if (id) {
      let oid;
      try {
        oid = new ObjectId(id);
      } catch {
        return json(400, { error: 'Invalid draft.' });
      }
      const current = await events.findOne({ _id: oid, organizerUid: user.id, status: 'draft' });
      if (!current) return json(404, { error: 'Draft not found.' });
      await events.updateOne(
        { _id: oid, organizerUid: user.id },
        { $set: { ...e, status: 'draft', updatedAt: now } }
      );
    } else {
      const result = await events.insertOne({
        ...e,
        organizerUid: user.id,
        organizerName: p.name,
        status: 'draft',
        ticketsSold: 0,
        ticketTypeSold: {},
        createdAt: now,
        updatedAt: now
      });
      id = String(result.insertedId);
    }
    return json(200, { data: { id: String(id), status: 'draft' } });
  }
  if (action === 'event-draft-publish') {
    if (!user) return json(401, { error: 'Sign in required.' });
    const p = await profile();
    if (!isOrganizer(p)) return json(403, { error: 'Organizer account required.' });
    let oid;
    try {
      oid = new ObjectId(String(body.eventId));
    } catch {
      return json(400, { error: 'Invalid draft.' });
    }
    const e = await events.findOne({ _id: oid, organizerUid: user.id, status: 'draft' });
    if (!e) return json(404, { error: 'Draft not found.' });
    if ((e.ticketTypes || []).some(t => Number(t.price) > 0)) {
      if (!p.payout) return json(400, { error: 'Add your bank account before publishing paid tickets.' });
      if (e.ticketTypes.some(t => Number(t.price) > 0 && Number(t.price) * 100 < MIN_PAID_KOBO))
        return json(400, { error: 'Paid tickets must cost at least NGN 200.' });
    }
    await events.updateOne(
      { _id: oid, organizerUid: user.id, status: 'draft' },
      { $set: { status: 'published', updatedAt: new Date() } }
    );
    return json(200, { data: { id: String(oid), status: 'published' } });
  }
  if (action === 'event-create') {
    if (!user) return json(401, { error: 'Sign in required.' });
    const p = await profile();
    if (!isOrganizer(p)) return json(403, { error: 'Organizer account required.' });
    const e = cleanEvent(body.event || {});
    if (!e)
      return json(400, {
        error: 'Add a title, a date and valid ticket types (price 0 or more, whole quantity of 1 or more).'
      });
    if ((e.ticketTypes || []).some(t => Number(t.price) > 0)) {
      if (!p.payout)
        return json(400, { error: 'Add your bank account on your profile before selling paid tickets.' });
      if (e.ticketTypes.some(t => Number(t.price) > 0 && Number(t.price) * 100 < MIN_PAID_KOBO))
        return json(400, { error: 'Paid tickets must cost at least NGN 200.' });
    }
    const record = {
      ...e,
      organizerUid: user.id,
      organizerName: p.name,
      status: 'published',
      ticketsSold: 0,
      ticketTypeSold: {},
      createdAt: new Date(),
      updatedAt: new Date()
    };
    const result = await events.insertOne(record);
    return json(200, { data: { id: String(result.insertedId) } });
  }
  if (action === 'event-update') {
    if (!user) return json(401, { error: 'Sign in required.' });
    const p = await profile();
    if (!isOrganizer(p)) return json(403, { error: 'Organizer account required.' });
    const id = new ObjectId(body.eventId),
      current = await events.findOne({ _id: id, organizerUid: user.id });
    if (!current) return json(404, { error: 'Event not found or you do not have access.' });
    const eventDate = new Date(`${String(current.date || '').slice(0, 10)}T00:00:00Z`);
    if (!Number.isFinite(eventDate.getTime()))
      return json(400, { error: 'This event has no valid scheduled date.' });
    if (eventDate.getTime() - Date.now() <= 7 * 24 * 60 * 60 * 1000)
      return json(403, { error: 'Event details are locked during the final 7 days before the event.' });
    if (Number(current.editCount || 0) >= 3)
      return json(403, { error: 'You have used all 3 allowed event edits.' });
    const patch = textFields(body.data);
    if (patch.title === '' || (patch.date !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(patch.date)))
      return json(400, { error: 'Enter a valid title and date.' });
    const updated = await events.updateOne(
      { _id: id, organizerUid: user.id, $or: [{ editCount: { $lt: 3 } }, { editCount: { $exists: false } }] },
      { $set: { ...patch, updatedAt: new Date() }, $inc: { editCount: 1 } }
    );
    if (!updated.matchedCount)
      return json(403, { error: 'The event edit limit has been reached. Refresh the page and try again.' });
    return json(200, { data: { editCount: Number(current.editCount || 0) + 1 } });
  }
  if (action === 'event-delete') {
    if (!user) return json(401, { error: 'Sign in required.' });
    const p = await profile();
    if (!isOrganizer(p)) return json(403, { error: 'Organizer account required.' });
    await events.updateOne(
      { _id: new ObjectId(body.eventId), organizerUid: user.id },
      { $set: { status: 'cancelled', updatedAt: new Date() } }
    );
    return json(200, { data: true });
  }
}
