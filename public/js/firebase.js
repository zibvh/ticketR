// Firebase client configuration. Replace the placeholder values with your Firebase web app config.
import { initializeApp } from 'https://www.gstatic.com/firebasejs/13.5.1/firebase-app.js';
import { getAuth, onAuthStateChanged, createUserWithEmailAndPassword, signInWithEmailAndPassword, signOut, updateProfile, GoogleAuthProvider, signInWithPopup } from 'https://www.gstatic.com/firebasejs/13.5.1/firebase-auth.js';
import { getFirestore, collection, doc, getDoc, getDocs, addDoc, setDoc, updateDoc, deleteDoc, query, where, orderBy, limit, serverTimestamp, runTransaction } from 'https://www.gstatic.com/firebasejs/13.5.1/firebase-firestore.js';
import { getStorage, ref, uploadBytes, getDownloadURL } from 'https://www.gstatic.com/firebasejs/13.5.1/firebase-storage.js';

const firebaseConfig = {
  apiKey: 'AIzaSyCHiK1jUGZ54j_gdIZkzhXwd87oUX7DGlk',
  authDomain: 'ticketr-7bb46.firebaseapp.com',
  projectId: 'ticketr-7bb46',
  storageBucket: 'ticketr-7bb46.firebasestorage.app',
  messagingSenderId: '704172066849',
  appId: '1:704172066849:web:7941956c5cde252d4cbb60',
  measurementId: 'G-FS9DLD5ZER'
};

export const configured = !Object.values(firebaseConfig).some(v => String(v).startsWith('YOUR_'));
export const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const db = getFirestore(app);
export const storage = getStorage(app);
export { onAuthStateChanged, createUserWithEmailAndPassword, signInWithEmailAndPassword, signOut, updateProfile, GoogleAuthProvider, signInWithPopup, collection, doc, getDoc, getDocs, addDoc, setDoc, updateDoc, deleteDoc, query, where, orderBy, limit, serverTimestamp, runTransaction, ref, uploadBytes, getDownloadURL };

export async function ensureProfile(user, displayName = '') {
  const profileRef = doc(db, 'users', user.uid);
  const snap = await getDoc(profileRef);
  if (!snap.exists()) {
    await setDoc(profileRef, {
      uid: user.uid,
      name: displayName || user.displayName || user.email?.split('@')[0] || 'TicketR user',
      email: user.email || '',
      role: 'attendee',
      createdAt: serverTimestamp()
    });
  }
  return (await getDoc(profileRef)).data();
}

export async function getCurrentProfile() {
  if (!auth.currentUser) return null;
  const snap = await getDoc(doc(db, 'users', auth.currentUser.uid));
  return snap.exists() ? snap.data() : ensureProfile(auth.currentUser);
}

export async function createEventRecord(data, posterFile) {
  const user = auth.currentUser;
  if (!user) throw new Error('Please sign in first.');
  let posterUrl = '';
  if (posterFile) {
    const safeName = `${Date.now()}-${posterFile.name.replace(/[^a-zA-Z0-9._-]/g, '-')}`;
    const fileRef = ref(storage, `event-posters/${user.uid}/${safeName}`);
    await uploadBytes(fileRef, posterFile, { contentType: posterFile.type });
    posterUrl = await getDownloadURL(fileRef);
  }
  const event = {
    ...data,
    posterUrl,
    organizerUid: user.uid,
    organizerName: user.displayName || user.email,
    status: 'published',
    ticketsSold: 0,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp()
  };
  return addDoc(collection(db, 'events'), event);
}

export async function registerFreeTicket(eventId, ticketTypeId) {
  const user = auth.currentUser;
  if (!user) throw new Error('Sign in to reserve your ticket.');
  const eventRef = doc(db, 'events', eventId);
  const ticketRef = doc(collection(db, 'tickets'));
  await runTransaction(db, async tx => {
    const eventSnap = await tx.get(eventRef);
    if (!eventSnap.exists()) throw new Error('This event is no longer available.');
    const event = eventSnap.data();
    if (event.status !== 'published') throw new Error('This event is not available.');
    const tier = (event.ticketTypes || []).find(t => t.id === ticketTypeId);
    if (!tier) throw new Error('Ticket type not found.');
    if (Number(tier.price) !== 0) throw new Error('Online payment is not connected yet.');
    if (Number(event.ticketsSold || 0) >= Number(event.capacity || 0)) throw new Error('This event is sold out.');
    const duplicateQuery = query(collection(db, 'tickets'), where('eventId', '==', eventId), where('ownerUid', '==', user.uid), where('status', '==', 'valid'));
    const existing = await tx.get(duplicateQuery);
    if (!existing.empty) throw new Error('You already have a ticket for this event.');
    tx.update(eventRef, { ticketsSold: Number(event.ticketsSold || 0) + 1, lastTicketId: ticketRef.id, updatedAt: serverTimestamp() });
    tx.set(ticketRef, {
      eventId,
      eventTitle: event.title,
      eventDate: event.date,
      eventVenue: event.venue,
      ownerUid: user.uid,
      ownerName: user.displayName || user.email,
      ownerEmail: user.email,
      ticketTypeId,
      ticketTypeName: tier.name,
      price: 0,
      status: 'valid',
      checkedIn: false,
      createdAt: serverTimestamp()
    });
  });
  return ticketRef.id;
}


export async function completeOnboarding(user, displayName, role) {
  if (!user) throw new Error('Please sign in to continue.');
  if (!['attendee', 'organizer'].includes(role)) throw new Error('Choose how you want to use ticketR.');
  const profileRef = doc(db, 'users', user.uid);
  const snap = await getDoc(profileRef);
  if (!snap.exists()) {
    // Firestore rules allow a new user to create an attendee profile first.
    await setDoc(profileRef, {
      uid: user.uid,
      name: displayName || user.displayName || user.email?.split('@')[0] || 'TicketR user',
      email: user.email || '',
      role: 'attendee',
      createdAt: serverTimestamp()
    });
  } else if (displayName && snap.data().name !== displayName) {
    await updateDoc(profileRef, { name: displayName });
  }
  if (role === 'organizer') {
    const latest = await getDoc(profileRef);
    if (latest.exists() && latest.data().role === 'attendee') {
      await updateDoc(profileRef, { role: 'organizer' });
    }
  }
  return (await getDoc(profileRef)).data();
}
