import { ObjectId } from 'mongodb';
import { json } from './core.mjs';
export async function dataActions(ctx) {
  const { action, body, user, database, tickets } = ctx;
  if (['get', 'list', 'update', 'delete'].includes(action)) {
    const allowed = ['users', 'events', 'tickets'];
    if (!allowed.includes(body.collection)) return json(400, { error: 'Invalid collection.' });
    if (!user && !(body.collection === 'events' && (action === 'get' || action === 'list')))
      return json(401, { error: 'Sign in required.' });
    const col = database.collection(body.collection);
    if (action === 'get') {
      let filter = {
        _id: body.collection === 'events' || body.collection === 'tickets' ? new ObjectId(body.id) : body.id
      };
      if (body.collection === 'tickets') filter.ownerUid = user.id;
      if (body.collection === 'users' && body.id !== user.id) return json(403, { error: 'Not allowed.' });
      if (body.collection === 'events') {
        const e = await col.findOne(filter);
        if (e && e.status !== 'published' && e.organizerUid !== user.id)
          return json(404, { error: 'Not found.' });
        if (!e) return json(200, { data: null });
        const soldRows = await tickets
          .aggregate([
            { $match: { eventId: body.id, status: { $in: ['valid', 'checked-in'] } } },
            { $group: { _id: '$ticketTypeId', count: { $sum: 1 } } }
          ])
          .toArray();
        const sold = { ...(e.ticketTypeSold || {}) };
        for (const row of soldRows) {
          const key = String(row._id).replace(/[^a-zA-Z0-9_-]/g, '_');
          if (sold[key] === undefined) sold[key] = row.count;
        }
        return json(200, { data: { ...e, ticketTypeSold: sold, id: String(e._id) } });
      }
      const x = await col.findOne(filter);
      return json(200, { data: x ? { ...x, id: String(x._id) } : null });
    }
    if (action === 'list') {
      let filter = {};
      for (const c of body.clauses || [])
        if (
          c.kind === 'where' &&
          c.op === '==' &&
          ['status', 'organizerUid', 'ownerUid', 'category', 'city'].includes(c.field) &&
          typeof c.value === 'string'
        )
          filter[c.field] = c.value;
      if (body.collection === 'users') filter._id = user.id;
      if (body.collection === 'tickets') filter.ownerUid = user.id;
      if (body.collection === 'events' && (!user || filter.organizerUid !== user.id))
        filter.status = 'published';
      let cursor = col.find(filter);
      const sort = (body.clauses || []).find(c => c.kind === 'orderBy');
      if (sort) cursor = cursor.sort({ [sort.field]: sort.direction === 'desc' ? -1 : 1 });
      const lim = (body.clauses || []).find(c => c.kind === 'limit');
      if (lim) cursor = cursor.limit(Math.min(Number(lim.value) || 60, 100));
      const rows = await cursor.toArray();
      return json(200, { data: rows.map(x => ({ ...x, id: String(x._id) })) });
    }
    if (action === 'update') {
      if (body.collection !== 'users' || body.id !== user.id) return json(403, { error: 'Not allowed.' });
      const name = String(body.data?.name || '')
        .trim()
        .slice(0, 100);
      if (!name) return json(400, { error: 'Enter a valid name.' });
      await col.updateOne({ _id: user.id }, { $set: { name, updatedAt: new Date() } });
      return json(200, { data: true });
    }
    return json(403, { error: 'Not allowed.' });
  }
}
