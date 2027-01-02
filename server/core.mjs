import { initializeApp, cert, getApps } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { MongoClient } from 'mongodb';
import { ensureIndexes } from './indexes.mjs';
let clientPromise;
export function firebaseAdminAuth() {
  if (!getApps().length) {
    const raw = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
    if (!raw) throw new Error('FIREBASE_SERVICE_ACCOUNT_JSON is missing from the server environment.');
    let credentials;
    try {
      credentials = JSON.parse(raw);
    } catch {
      throw new Error('FIREBASE_SERVICE_ACCOUNT_JSON must contain valid service-account JSON.');
    }
    initializeApp({ credential: cert(credentials), projectId: credentials.project_id || 'ticketr-7bb46' });
  }
  return getAuth();
}
export async function client() {
  if (!clientPromise) {
    if (!process.env.MONGODB_URI) throw new Error('MONGODB_URI is missing.');
    clientPromise = new MongoClient(process.env.MONGODB_URI).connect();
  }
  return clientPromise;
}
// Indexes are created once per server start. One that fails (e.g. duplicate old data) is logged, not fatal.
let indexed;
export async function db() {
  const database = (await client()).db(process.env.MONGODB_DB || 'ticketr');
  indexed ??= ensureIndexes(database);
  await indexed;
  return database;
}
export const json = (statusCode, data) => ({
  statusCode,
  headers: {
    'Content-Type': 'application/json',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Access-Control-Allow-Methods': 'POST, OPTIONS'
  },
  body: JSON.stringify(data)
});
export const isOrganizer = p => ['organizer', 'admin'].includes(p?.role);
export async function paystack(path, body) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 12000);
  try {
    const r = await fetch(`https://api.paystack.co${path}`, {
      method: body ? 'POST' : 'GET',
      headers: {
        Authorization: `Bearer ${process.env.PAYSTACK_SECRET_KEY}`,
        'Content-Type': 'application/json'
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
      signal: controller.signal
    });
    let j;
    try {
      j = await r.json();
    } catch {
      throw new Error('Paystack returned an unreadable response. Please try again.');
    }
    if (!r.ok || !j.status) throw new Error(j.message || 'Paystack request failed.');
    return j.data;
  } catch (error) {
    if (error?.name === 'AbortError') throw new Error('Paystack took too long to respond. Please try again.');
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

export const baseUrlOf = event =>
  (process.env.URL || event.headers.origin || 'https://ticketr.onrender.com').replace(/\/$/, '');
