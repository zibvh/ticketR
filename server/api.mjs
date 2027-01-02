// Router: works out who is calling, checks their account standing, then hands over to a module.
import { db, json, firebaseAdminAuth } from './core.mjs';
import { paystackWebhook, paymentActions } from './payments.mjs';
import { accountActions } from './account.mjs';
import { eventActions } from './events.mjs';
import { discountActions } from './discounts.mjs';
import { admissionActions } from './admissions.mjs';
import { dataActions } from './data.mjs';
import { bankAction } from './bank.mjs';
import { adminAction } from './admin.mjs';

// Account standing. 'suspended' is read-only; 'blocked' and 'removed' cannot use the account at all.
const STATUS_MESSAGE = {
  suspended:
    'Your account is suspended. You can view your tickets, but you cannot buy, create or manage anything.',
  blocked: 'Your account has been blocked. Email useticketr@gmail.com.',
  removed: 'This account has been removed.'
};
const SUSPENDED_CAN = [
  'profile',
  'get',
  'list',
  'ticket-token',
  'payment-verify',
  'organizer-tickets',
  'organizer-earnings',
  'discount-list'
];

// Returns the signed-in user, null for guests, or {response} when the token cannot be used.
async function authenticate(headers) {
  const token = (headers.authorization || headers.Authorization || '').replace(/^Bearer\s+/i, '');
  if (!token) return { user: null };
  try {
    const decoded = await firebaseAdminAuth().verifyIdToken(token);
    if (decoded.firebase?.sign_in_provider === 'password' && !decoded.email_verified)
      return { response: json(401, { error: 'Confirm your email first, then sign in.' }) };
    const email = String(decoded.email || '')
      .trim()
      .toLowerCase();
    const users = (await db()).collection('users');
    let id = decoded.uid;
    // Accounts made before Firebase are matched by email, ignoring letter case.
    if (email && !(await users.findOne({ _id: decoded.uid }))) {
      const legacy = await users.findOne({ email }, { collation: { locale: 'en', strength: 2 } });
      if (legacy) id = String(legacy._id);
    }
    return { user: { id, uid: decoded.uid, email, displayName: decoded.name || email.split('@')[0] || '' } };
  } catch (error) {
    console.error('Firebase token verification failed:', error.message);
    return { response: json(401, { error: 'Your session expired. Sign in again.' }) };
  }
}

const ACTIONS = [
  accountActions,
  eventActions,
  discountActions,
  paymentActions,
  admissionActions,
  dataActions
];

export async function handler(event) {
  if (event.httpMethod === 'OPTIONS') return json(200, {});
  if (event.httpMethod !== 'POST') return json(405, { error: 'Method not allowed' });
  if (event.headers['x-paystack-signature']) return paystackWebhook(event);
  try {
    const body = JSON.parse(event.body || '{}'),
      { action } = body;
    const { user, response } = await authenticate(event.headers);
    if (response) return response;

    const database = await db();
    const users = database.collection('users'),
      events = database.collection('events');
    const tickets = database.collection('tickets'),
      payments = database.collection('paymentReferences');
    const profile = () => (user ? users.findOne({ _id: user.id }) : null);

    if (user) {
      const standing = (await profile())?.status;
      if (STATUS_MESSAGE[standing] && !(standing === 'suspended' && SUSPENDED_CAN.includes(action)))
        return json(403, { error: STATUS_MESSAGE[standing], code: standing });
    }
    if (String(action).startsWith('admin-')) {
      if (!user) return json(401, { error: 'Sign in required.' });
      if ((await profile())?.role !== 'admin') return json(403, { error: 'Admin access only.' });
      return await adminAction(database, user.id, action, body);
    }
    if (['bank-list', 'bank-lookup', 'bank-verify', 'bank-save'].includes(action)) {
      if (!user) return json(401, { error: 'Sign in required.' });
      return await bankAction(users, user, action, body);
    }

    const ctx = { action, body, user, database, users, events, tickets, payments, profile, event };
    for (const run of ACTIONS) {
      const result = await run(ctx);
      if (result) return result;
    }
    return json(400, { error: 'Unknown action.' });
  } catch (err) {
    console.error(err);
    return json(500, {
      error:
        err.name === 'Error' && err.message
          ? err.message
          : 'Something went wrong on our side. Please try again.'
    });
  }
}
