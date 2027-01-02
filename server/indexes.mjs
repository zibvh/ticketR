// Every index the app's queries rely on. createIndex does nothing if the index already exists.
const INDEXES = {
  users: [[{ email: 1 }, { collation: { locale: 'en', strength: 2 } }], [{ role: 1 }], [{ createdAt: -1 }]],
  events: [[{ status: 1, date: 1 }], [{ organizerUid: 1, createdAt: -1 }], [{ createdAt: -1 }]],
  tickets: [
    [{ entryCode: 1 }, { unique: true, partialFilterExpression: { entryCode: { $exists: true } } }],
    [{ paymentReference: 1 }],
    [{ eventId: 1, ticketTypeId: 1, status: 1 }],
    [{ eventId: 1, createdAt: -1 }],
    [{ ownerUid: 1, createdAt: -1 }]
  ],
  paymentReferences: [
    [{ reference: 1 }, { unique: true }],
    [{ organizerUid: 1, status: 1 }],
    [{ status: 1, createdAt: -1 }]
  ],
  discounts: [[{ eventId: 1, code: 1 }, { unique: true }]]
};

export async function ensureIndexes(database) {
  const jobs = Object.entries(INDEXES).flatMap(([name, list]) =>
    list.map(([keys, options]) =>
      database
        .collection(name)
        .createIndex(keys, options)
        .catch(error => console.error(`Index on ${name} ${JSON.stringify(keys)} failed:`, error.message))
    )
  );
  await Promise.all(jobs);
}
