import { ObjectId } from 'mongodb';
import { json } from './core.mjs';
export const ADMIN_PAGE = 20;
export const searchFilter = (q, fields) => {
  const text = String(q || '')
    .trim()
    .slice(0, 80);
  if (!text) return {};
  const $regex = text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return { $or: fields.map(f => ({ [f]: { $regex, $options: 'i' } })) };
};
// Every admin action goes through here. The caller has already checked role === 'admin'.
export async function adminAction(database, adminId, action, body) {
  const users = database.collection('users'),
    events = database.collection('events'),
    tickets = database.collection('tickets'),
    payments = database.collection('paymentReferences');
  if (action === 'admin-stats') {
    const [userCount, organizers, eventCount, live, sold, checkedIn, refunds, money] = await Promise.all([
      users.countDocuments({}),
      users.countDocuments({ role: 'organizer' }),
      events.countDocuments({}),
      events.countDocuments({ status: 'published' }),
      tickets.countDocuments({}),
      tickets.countDocuments({ status: 'checked-in' }),
      payments.countDocuments({ status: 'needs_refund' }),
      payments
        .aggregate([
          { $match: { status: 'success' } },
          { $group: { _id: null, total: { $sum: '$amount' }, fees: { $sum: '$platformFee' } } }
        ])
        .toArray()
    ]);
    return json(200, {
      data: {
        users: userCount,
        organizers,
        events: eventCount,
        live,
        tickets: sold,
        checkedIn,
        refunds,
        revenue: (money[0]?.total || 0) / 100,
        fees: (money[0]?.fees || 0) / 100
      }
    });
  }
  if (action === 'admin-list') {
    const types = {
      events: [
        events,
        ['title', 'organizerName', 'city'],
        ['title', 'organizerName', 'city', 'date', 'status', 'ticketsSold']
      ],
      users: [users, ['name', 'email'], ['name', 'email', 'role', 'status', 'createdAt', 'payout']],
      payments: [
        payments,
        ['reference', 'buyerEmail'],
        ['reference', 'buyerEmail', 'amount', 'quantity', 'status', 'reason', 'createdAt']
      ]
    };
    if (!Object.hasOwn(types, body.type)) return json(400, { error: 'Unknown list.' });
    const [col, searchable, shown] = types[body.type],
      page = Math.max(0, Math.floor(Number(body.page) || 0));
    const filter = searchFilter(body.q, searchable);
    if (body.type === 'users' && body.role === 'organizer') filter.role = 'organizer';
    if (body.type === 'users' && body.role === 'attendee') filter.role = 'attendee';
    if (body.type === 'payments') filter.status = { $in: ['needs_refund', 'refunded', 'success'] };
    const rows = await col
      .find(filter)
      .sort({ createdAt: -1, _id: -1 })
      .skip(page * ADMIN_PAGE)
      .limit(ADMIN_PAGE + 1)
      .toArray();
    return json(200, {
      data: {
        rows: rows
          .slice(0, ADMIN_PAGE)
          .map(r => ({ id: String(r._id), ...Object.fromEntries(shown.map(k => [k, r[k]])) })),
        more: rows.length > ADMIN_PAGE
      }
    });
  }
  if (action === 'admin-event-status') {
    if (!['published', 'cancelled'].includes(body.status) || !/^[a-f0-9]{24}$/i.test(String(body.eventId)))
      return json(400, { error: 'Invalid request.' });
    const r = await events.updateOne(
      { _id: new ObjectId(body.eventId) },
      {
        $set: { status: body.status, updatedAt: new Date(), moderatedBy: adminId },
        $unset: { hiddenWithAccount: '' }
      }
    );
    return r.matchedCount ? json(200, { data: true }) : json(404, { error: 'Event not found.' });
  }
  if (action === 'admin-user-role') {
    if (!['attendee', 'organizer'].includes(body.role))
      return json(400, { error: 'Choose attendee or organizer.' });
    if (body.userId === adminId) return json(400, { error: 'You cannot change your own role.' });
    const r = await users.updateOne(
      { _id: String(body.userId), role: { $ne: 'admin' } },
      { $set: { role: body.role, updatedAt: new Date(), moderatedBy: adminId } }
    );
    return r.matchedCount
      ? json(200, { data: true })
      : json(404, { error: 'User not found, or is an admin.' });
  }
  if (action === 'admin-user-status') {
    const userId = String(body.userId),
      status = body.status;
    if (!['active', 'suspended', 'blocked', 'removed'].includes(status))
      return json(400, { error: 'Invalid status.' });
    if (userId === adminId) return json(400, { error: 'You cannot change your own account.' });
    const set = { status, updatedAt: new Date(), moderatedBy: adminId };
    if (status === 'removed') Object.assign(set, { name: 'Removed user', email: '' });
    // Removed is final, and admin accounts can only be changed in the database.
    const r = await users.updateOne(
      { _id: userId, role: { $ne: 'admin' }, status: { $ne: 'removed' } },
      { $set: set, ...(status === 'removed' ? { $unset: { payout: '' } } : {}) }
    );
    if (!r.matchedCount) return json(404, { error: 'User not found, already removed, or is an admin.' });
    // Blocking or removing an organiser takes their events off sale; reactivating puts back only those.
    if (status === 'blocked' || status === 'removed')
      await events.updateMany(
        { organizerUid: userId, status: 'published' },
        { $set: { status: 'cancelled', hiddenWithAccount: true } }
      );
    if (status === 'active' || status === 'suspended')
      await events.updateMany(
        { organizerUid: userId, hiddenWithAccount: true },
        { $set: { status: 'published' }, $unset: { hiddenWithAccount: '' } }
      );
    return json(200, { data: true });
  }
  if (action === 'admin-mark-refunded') {
    const r = await payments.updateOne(
      { reference: String(body.reference), status: 'needs_refund' },
      { $set: { status: 'refunded', refundedAt: new Date(), moderatedBy: adminId } }
    );
    return r.matchedCount
      ? json(200, { data: true })
      : json(404, { error: 'No refund is waiting for that reference.' });
  }
  return json(400, { error: 'Unknown action.' });
}
