import { ObjectId } from 'mongodb';
import { randomBytes } from 'node:crypto';
import { json, isOrganizer } from './core.mjs';
import { sha, uniqueEntryCode } from './tickets.mjs';
export async function admissionActions(ctx) {
  const { action, body, user, events, tickets, profile } = ctx;
  if (action === 'ticket-token') {
    let id;
    try {
      id = new ObjectId(String(body.ticketId));
    } catch {
      return json(400, { error: 'Invalid ticket.' });
    }
    const t = await tickets.findOne({ _id: id });
    if (!t) return json(404, { error: 'Ticket not found.' });
    const access = String(body.accessKey || '');
    const authorized =
      (user && t.ownerUid === user.id) || (access && t.accessHash && sha(access) === t.accessHash);
    if (!authorized)
      return json(403, {
        error: 'This ticket link is invalid. Open the ticket from the email sent to its attendee.'
      });
    if (t.status !== 'valid' || t.checkedIn)
      return json(409, { error: 'This ticket has already been checked in or is no longer valid.' });
    let entryCode = t.entryCode;
    if (!entryCode) {
      entryCode = await uniqueEntryCode(tickets);
      await tickets.updateOne(
        { _id: id, status: 'valid', checkedIn: false, entryCode: { $exists: false } },
        { $set: { entryCode } }
      );
    }
    let qrToken = t.qrToken;
    if (!qrToken) {
      await tickets.updateOne(
        { _id: id, qrToken: { $exists: false } },
        { $set: { qrToken: randomBytes(16).toString('hex').toUpperCase() } }
      );
      qrToken = (await tickets.findOne({ _id: id })).qrToken;
    }
    return json(200, {
      data: {
        qrPayload: `TRQR:${String(t._id)}:${qrToken}`,
        entryCode,
        ticket: {
          id: String(t._id),
          eventTitle: t.eventTitle,
          eventDate: t.eventDate,
          eventVenue: t.eventVenue,
          ownerName: t.ownerName,
          ownerEmail: t.ownerEmail,
          ticketTypeName: t.ticketTypeName
        }
      }
    });
  }
  if (action === 'organizer-tickets') {
    if (!user) return json(401, { error: 'Sign in required.' });
    const p = await profile();
    if (!isOrganizer(p)) return json(403, { error: 'Organizer account required.' });
    const own = await events.find({ organizerUid: user.id }).project({ _id: 1 }).toArray();
    const ids = own.map(x => String(x._id));
    if (!ids.length) return json(200, { data: [] });
    const rows = await tickets
      .find({ eventId: { $in: ids } })
      .sort({ createdAt: -1 })
      .limit(100)
      .toArray();
    return json(200, { data: rows.map(x => ({ ...x, id: String(x._id) })) });
  }
  if (action === 'ticket-checkin') {
    if (!user) return json(401, { error: 'Sign in required.' });
    const p = await profile();
    if (!isOrganizer(p)) return json(403, { error: 'Organizer account required.' });
    const supplied = String(body.code || '')
      .trim()
      .toUpperCase();
    let t, consumeFilter;
    const qrMatch = supplied.match(/^TRQR:([A-F0-9]{24}):([A-F0-9]{32})$/);
    if (qrMatch) {
      let qrId;
      try {
        qrId = new ObjectId(qrMatch[1]);
      } catch {
        return json(409, { error: 'This QR code is invalid.' });
      }
      t = await tickets.findOne({ _id: qrId, qrToken: qrMatch[2], status: 'valid', checkedIn: false });
      consumeFilter = { _id: qrId, qrToken: qrMatch[2], status: 'valid', checkedIn: false };
    } else if (/^[A-F0-9]{12}$/.test(supplied)) {
      t = await tickets.findOne({ entryCode: supplied, status: 'valid', checkedIn: false });
      consumeFilter = { _id: t?._id, entryCode: supplied, status: 'valid', checkedIn: false };
    } else return json(409, { error: 'Enter the 12-character entry code or scan the ticket QR code.' });
    if (!t) return json(409, { error: 'That ticket code is invalid or already used.' });
    const e = await events.findOne({ _id: new ObjectId(t.eventId), organizerUid: user.id });
    if (!e) return json(403, { error: 'This ticket is not for one of your events.' });
    const result = await tickets.updateOne(consumeFilter, {
      $set: { status: 'checked-in', checkedIn: true, checkedInAt: new Date() },
      $unset: { qrTokenExpiresAt: '' }
    });
    if (!result.modifiedCount) return json(409, { error: 'Ticket already used or invalid.' });
    return json(200, { data: { success: true, attendee: t.ownerName || t.ownerEmail, event: t.eventTitle } });
  }
}
