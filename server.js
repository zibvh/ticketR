import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import admin from 'firebase-admin';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const publicDir = path.join(__dirname, 'public');
const app = express();

const PAYSTACK_SECRET_KEY = process.env.PAYSTACK_SECRET_KEY;
const APP_URL = (process.env.APP_URL || '').replace(/\/$/, '');

app.use(express.json({ limit: '100kb' }));

let db;
let auth;
let firebaseReady = false;

function initFirebase() {
  if (firebaseReady) return;
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT;
  if (!raw) throw new Error('FIREBASE_SERVICE_ACCOUNT is not configured on Vercel.');
  const credentials = JSON.parse(raw);
  if (!admin.apps.length) {
    admin.initializeApp({ credential: admin.credential.cert(credentials) });
  }
  db = admin.firestore();
  auth = admin.auth();
  firebaseReady = true;
}

async function requireUser(req, res, next) {
  try {
    initFirebase();
    const match = (req.headers.authorization || '').match(/^Bearer (.+)$/i);
    if (!match) return res.status(401).json({ error: 'Please sign in to continue.' });
    req.user = await auth.verifyIdToken(match[1]);
    return next();
  } catch (error) {
    console.error('Authentication error:', error.message);
    return res.status(401).json({ error: 'Your session could not be verified. Please sign in again.' });
  }
}

function requirePaystack(res) {
  if (!PAYSTACK_SECRET_KEY) {
    res.status(503).json({ error: 'Paystack is not configured yet. Add PAYSTACK_SECRET_KEY to Vercel environment variables.' });
    return false;
  }
  return true;
}

app.get('/health', (_req, res) => res.status(200).json({ status: 'ok', service: 'ticketR' }));

app.get('/api/config', (_req, res) => {
  res.json({ paystackPublicKey: process.env.PAYSTACK_PUBLIC_KEY || '' });
});

app.post('/api/payments/initialize', requireUser, async (req, res) => {
  if (!requirePaystack(res)) return;
  try {
    const { eventId, ticketTypeId } = req.body || {};
    if (typeof eventId !== 'string' || typeof ticketTypeId !== 'string') {
      return res.status(400).json({ error: 'Choose a valid event and ticket type.' });
    }

    const eventRef = db.collection('events').doc(eventId);
    const snap = await eventRef.get();
    if (!snap.exists) return res.status(404).json({ error: 'Event not found.' });

    const event = snap.data();
    if (event.status !== 'published') return res.status(400).json({ error: 'This event is not available.' });

    const tier = (event.ticketTypes || []).find(item => item.id === ticketTypeId);
    if (!tier) return res.status(404).json({ error: 'Ticket type not found.' });

    const price = Number(tier.price);
    if (!Number.isSafeInteger(price) || price <= 0) {
      return res.status(400).json({ error: 'This is not a paid ticket.' });
    }
    if (Number(event.ticketsSold || 0) >= Number(event.capacity || 0)) {
      return res.status(409).json({ error: 'This event is sold out.' });
    }
    if (Number((event.ticketTypeSold || {})[ticketTypeId] || 0) >= Number(tier.quantity || 0)) {
      return res.status(409).json({ error: 'This ticket type is sold out.' });
    }

    const user = await auth.getUser(req.user.uid);
    if (!user.email) return res.status(400).json({ error: 'Your account needs an email address to purchase a ticket.' });

    const base = APP_URL || `${req.protocol}://${req.get('host')}`;
    const response = await fetch('https://api.paystack.co/transaction/initialize', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${PAYSTACK_SECRET_KEY}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        email: user.email,
        amount: price * 100,
        currency: 'NGN',
        callback_url: `${base}/html/payment-success.html`,
        metadata: { eventId, ticketTypeId, uid: req.user.uid }
      })
    });

    const data = await response.json();
    if (!response.ok || !data.status || !data.data?.authorization_url) {
      console.error('Paystack initialize failed:', data);
      return res.status(502).json({ error: data.message || 'Could not start payment.' });
    }
    return res.json({
      authorizationUrl: data.data.authorization_url,
      reference: data.data.reference
    });
  } catch (error) {
    console.error('Payment initialization error:', error);
    return res.status(500).json({ error: 'Could not start payment. Please try again.' });
  }
});

app.post('/api/payments/verify', requireUser, async (req, res) => {
  if (!requirePaystack(res)) return;
  try {
    const reference = String(req.body?.reference || '').trim();
    if (!reference || reference.length > 150) {
      return res.status(400).json({ error: 'A valid payment reference is required.' });
    }

    const paymentRef = db.collection('paymentReferences').doc(reference);
    const prior = await paymentRef.get();
    if (prior.exists) {
      const saved = prior.data();
      if (saved.uid !== req.user.uid) return res.status(403).json({ error: 'This payment belongs to another account.' });
      return res.json({ success: true, ticketId: saved.ticketId, alreadyProcessed: true });
    }

    const response = await fetch(`https://api.paystack.co/transaction/verify/${encodeURIComponent(reference)}`, {
      headers: { Authorization: `Bearer ${PAYSTACK_SECRET_KEY}` }
    });
    const result = await response.json();

    if (!response.ok || !result.status || result.data?.status !== 'success') {
      return res.status(402).json({ error: result.message || 'Payment has not been confirmed.' });
    }

    const payment = result.data;
    const meta = payment.metadata || {};
    if (meta.uid !== req.user.uid) return res.status(403).json({ error: 'This payment belongs to another account.' });
    if (payment.currency !== 'NGN') return res.status(400).json({ error: 'Unexpected payment currency.' });

    const eventId = String(meta.eventId || '');
    const ticketTypeId = String(meta.ticketTypeId || '');
    if (!eventId || !ticketTypeId) return res.status(400).json({ error: 'Payment is missing event details.' });

    const eventRef = db.collection('events').doc(eventId);
    const ticketRef = db.collection('tickets').doc();
    const user = await auth.getUser(req.user.uid);

    const ticketId = await db.runTransaction(async tx => {
      const priorSnap = await tx.get(paymentRef);
      if (priorSnap.exists) {
        const saved = priorSnap.data();
        if (saved.uid !== req.user.uid) throw new Error('This payment belongs to another account.');
        return saved.ticketId;
      }

      const eventSnap = await tx.get(eventRef);
      if (!eventSnap.exists) throw new Error('Event not found.');
      const event = eventSnap.data();
      if (event.status !== 'published') throw new Error('This event is no longer available.');

      const tier = (event.ticketTypes || []).find(item => item.id === ticketTypeId);
      if (!tier) throw new Error('Ticket type not found.');

      const expected = Math.round(Number(tier.price) * 100);
      if (!Number.isSafeInteger(expected) || expected <= 0 || Number(payment.amount) !== expected) {
        throw new Error('The amount paid does not match this ticket price.');
      }

      const sold = Number(event.ticketsSold || 0);
      const capacity = Number(event.capacity || 0);
      const tierMap = { ...(event.ticketTypeSold || {}) };
      const tierSold = Number(tierMap[ticketTypeId] || 0);
      if (sold >= capacity || tierSold >= Number(tier.quantity || 0)) {
        throw new Error('Payment was received, but this ticket allocation is now sold out. Contact support with your payment reference.');
      }

      tierMap[ticketTypeId] = tierSold + 1;
      tx.update(eventRef, {
        ticketsSold: sold + 1,
        ticketTypeSold: tierMap,
        updatedAt: admin.firestore.FieldValue.serverTimestamp()
      });
      tx.create(ticketRef, {
        eventId,
        eventTitle: event.title,
        eventDate: event.date,
        eventVenue: event.venue,
        ownerUid: req.user.uid,
        ownerName: user.displayName || user.email || 'Ticket holder',
        ownerEmail: user.email || '',
        ticketTypeId,
        ticketTypeName: tier.name,
        price: Number(tier.price),
        currency: 'NGN',
        status: 'valid',
        checkedIn: false,
        paymentReference: reference,
        paymentStatus: 'success',
        createdAt: admin.firestore.FieldValue.serverTimestamp()
      });
      tx.create(paymentRef, {
        uid: req.user.uid,
        eventId,
        ticketId: ticketRef.id,
        amount: Number(payment.amount),
        currency: payment.currency,
        status: 'success',
        createdAt: admin.firestore.FieldValue.serverTimestamp()
      });
      return ticketRef.id;
    });

    return res.json({ success: true, ticketId });
  } catch (error) {
    console.error('Payment verification error:', error);
    return res.status(400).json({ error: error.message || 'Could not verify payment.' });
  }
});

// Local development fallback. Vercel serves files in /public from its CDN.
app.use(express.static(publicDir, { extensions: ['html'] }));
app.get('*', (_req, res) => res.sendFile(path.join(publicDir, 'index.html')));

const PORT = process.env.PORT || 3000;
app.listen(PORT, '0.0.0.0', () => console.log(`ticketR listening on ${PORT}`));
