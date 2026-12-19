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

Firebase Authentication, Firestore and Storage are accessed directly from the browser under the deployed security rules. Paid payments use the separate Render Express API described above; Firebase Hosting serves only the frontend.


## Deployment architecture: Firebase Hosting + Render API

The frontend is deployed to Firebase Hosting. Render runs only the Node.js payment API; it does not host or serve the website. This avoids Firebase Cloud Functions and does not require upgrading Firebase to Blaze.

### 1. Deploy the website to Firebase Hosting

1. Install the Firebase CLI: `npm install -g firebase-tools`.
2. From this project folder, run `firebase login`.
3. Confirm `.firebaserc` points to your Firebase project (`zibahuploads` in the supplied configuration).
4. Set the Render API URL in `js/api-config.js` after creating the Render service. Example: `https://ticketr-api.onrender.com`.
5. Deploy the website: `firebase deploy --only hosting`.
6. The default hosting URLs are `https://zibahuploads.web.app` and `https://zibahuploads.firebaseapp.com` unless you configure a custom domain.

### 2. Deploy the payment API to Render

Create a **Web Service** connected to this repository. Runtime: Node. Build command: `npm install`. Start command: `npm start`. Set the Root Directory to the folder containing `package.json` (the `ticketR` project folder if the repository has a parent folder). Render runs only `server.js`; the website remains on Firebase Hosting.

Add these environment variables in Render → Environment:

- `NODE_ENV` = `production`
- `FRONTEND_URL` = your primary Firebase Hosting URL, e.g. `https://zibahuploads.web.app`
- `ALLOWED_ORIGINS` = comma-separated allowed frontend origins, e.g. `https://zibahuploads.web.app,https://zibahuploads.firebaseapp.com` (include your custom domain too, if configured)
- `PAYSTACK_SECRET_KEY` = Paystack secret test key (`sk_test_...`) while testing
- `FIREBASE_SERVICE_ACCOUNT` = the complete Firebase service-account JSON on one line

Create the service account in Firebase Console → Project settings → Service accounts → Generate new private key. Put the JSON only in Render environment variables; never put it in frontend files or GitHub. This uses Firebase Admin SDK on Render and does not require Firebase Cloud Functions or the Blaze plan.

### 3. Connect the frontend to Render

Edit `js/api-config.js` and replace the placeholder with the exact Render backend URL, without a trailing slash. Redeploy Firebase Hosting after changing it. The URL is public; it contains no secret.

The backend exposes `/health` for uptime checks. It verifies Firebase ID tokens, initializes Paystack transactions using the secret key, and verifies payment amounts and metadata before creating tickets in Firestore. Paystack redirects the buyer back to the Firebase-hosted `html/payment-success.html` page.

### 4. Test before launch

Use matching Paystack test keys. Complete a test transaction and confirm the browser returns to the Firebase-hosted site, the API verifies it, and exactly one paid ticket appears in Firestore. The current flow verifies on the return page; add Paystack webhook reconciliation before public launch so payments can be recovered if a buyer closes the browser before returning. Also add refund handling, payout handling, rate limits, audit logs, email delivery, support workflows, and organizer verification before a public launch.

The free-ticket flow remains on the existing Firebase client SDK and Firestore rules. Paid ticket creation is server-only through Render.
