# ticketR

A Firebase-powered event ticketing web app starter built with vanilla HTML, CSS and JavaScript. The original ticketR organizer landing page and its visual direction are preserved.

## Included

- Existing organizer-first homepage
- Public event discovery with search/category/city filters
- Event detail pages
- Email/password signup and login with Firebase Authentication
- Attendee dashboard and ticket wallet
- Organizer profile activation and event publishing
- Event poster uploads to Firebase Storage
- Free ticket reservations with transaction-based inventory updates
- Digital QR tickets and camera/manual ticket check-in
- Firestore and Storage security rules
- Firebase Hosting configuration and Firestore indexes

## Firebase setup

1. Create a Firebase project at https://console.firebase.google.com/.
2. The supplied Firebase web-app configuration is already installed in `js/firebase.js` and targets the `zibahuploads` project. If you intend to use a different Firebase project, replace that configuration with the new project’s web-app config.
4. In Firebase Authentication, enable **Email/Password** sign-in.
5. Create a **Cloud Firestore** database in production mode.
6. Enable **Storage** and choose the bucket for your project.
7. Install the Firebase CLI: `npm install -g firebase-tools`.
8. Sign in: `firebase login`.
9. The Firebase CLI is preconfigured to deploy to project `zibahuploads` via `.firebaserc`.
10. From this project folder, deploy rules and indexes: `firebase deploy --only firestore:rules,firestore:indexes,storage`.
11. Test locally with `firebase emulators:start` or deploy the site with `firebase deploy --only hosting`.

You can also use Firebase Hosting's GitHub integration, but do not commit private service-account keys. The browser Firebase config is expected to be public; access control is enforced by Firebase Security Rules.

## First-use flow

1. Open the website and create an account.
2. Visit **Sell tickets**.
3. Activate organizer access for your account.
4. Create an event, add one or more ticket types, and optionally upload a poster.
5. The event appears on the Events page.
6. Attendees can create accounts and reserve free tickets.
7. Ticket holders open their ticket QR code; organizers use `html/scan.html` to scan or manually validate the ticket ID.

## Current limitations — read before launch

- Paid checkout is wired through the Node.js/Express server and Paystack. It is not live until the Render environment variables are configured and a complete test transaction is verified.
- Free-ticket registration currently permits one valid ticket per account per event and enforces the event's overall capacity. Ticket-type quantities are currently descriptive; separate per-tier inventory enforcement should be added before relying on tier-specific caps.
- The organizer activation step is self-service for this prototype. Before a public launch, add organizer verification/approval and stronger abuse controls.
- The camera scanner uses a third-party browser QR library. Camera access requires HTTPS or localhost and user permission.
- The terms page is a pre-launch placeholder, not legal advice or a final agreement.
- Before public launch, add Paystack webhooks/reconciliation, refunds, payout handling, rate limits, audit logs, email delivery, support workflows, and proper organizer verification. Add webhook reconciliation for cases where a buyer closes the browser before returning.

## Data model

- `users/{uid}` — name, email, role
- `events/{eventId}` — event details, organizer UID, ticket types, total capacity and tickets sold
- `tickets/{ticketId}` — owner, event, ticket type, status and check-in state
- `event-posters/{uid}/{fileName}` — uploaded poster images

## Notes

No separate Express server is required for the included MVP. Firebase Authentication, Firestore and Storage are accessed directly from the browser under the deployed security rules. Payments require trusted server-side code and are intentionally left disconnected rather than simulated.


## Render deployment (Node.js Web Service)

Create a **Web Service** on Render (not a Static Site). Runtime: Node. Build command: `npm install`. Start command: `npm start`. Root directory: the folder containing `package.json` (leave blank if this repository root is `ticketR/`). The service serves the existing frontend and exposes `/health`. Free instances may sleep when idle.

## Render environment variables

Add these in Render → service → Environment:
- `NODE_ENV` = `production`
- `APP_URL` = exact Render URL, e.g. `https://ticketr.onrender.com`
- `PAYSTACK_PUBLIC_KEY` = Paystack public key (`pk_test_...` while testing)
- `PAYSTACK_SECRET_KEY` = Paystack secret key (`sk_test_...` while testing)
- `FIREBASE_SERVICE_ACCOUNT` = complete Firebase service-account JSON on one line

Create the service account in Firebase Console → Project settings → Service accounts → Generate new private key. Put the JSON only in Render environment variables; never put it in frontend files or GitHub. This uses Firebase Admin SDK on the Render server and does not require Firebase Cloud Functions or the Blaze plan. Protect the private key.

The current checkout initializes transactions server-side using the Paystack secret key, so the public key is retained as a Render variable for future Paystack.js use but is not required by the redirect checkout flow.

## Payment flow

The signed-in attendee selects a paid ticket; the browser sends a Firebase ID token and event/tier IDs to `/api/payments/initialize`. The server reads the authoritative price from Firestore and initializes Paystack. Paystack returns to `html/payment-success.html`, which asks the server to verify the transaction. Only after successful verification and amount/metadata checks does the server create the paid ticket and update sales counters. Free ticket reservations keep using the existing Firestore transaction flow. Paid ticket idempotency is stored in `paymentReferences` (client access is denied by default under the current rules).

**Testing:** Use matching Paystack test public/secret keys, complete a test transaction, confirm redirect to a ticket page, and confirm only one ticket is created. Add Paystack webhook reconciliation before public launch.
