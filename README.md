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

- **Paid ticket checkout is not implemented.** Paid ticket types can be listed, but purchase attempts are blocked. Do not advertise paid checkout as operational yet.
- Free-ticket registration currently permits one valid ticket per account per event and enforces the event's overall capacity. Ticket-type quantities are currently descriptive; separate per-tier inventory enforcement should be added before relying on tier-specific caps.
- The organizer activation step is self-service for this prototype. Before a public launch, add organizer verification/approval and stronger abuse controls.
- The camera scanner uses a third-party browser QR library. Camera access requires HTTPS or localhost and user permission.
- The terms page is a pre-launch placeholder, not legal advice or a final agreement.
- Before public launch, add server-side payment verification (e.g. a Firebase Cloud Function for Paystack/Flutterwave webhooks), refunds, payout handling, rate limits, audit logs, email delivery, and proper organizer verification.

## Data model

- `users/{uid}` — name, email, role
- `events/{eventId}` — event details, organizer UID, ticket types, total capacity and tickets sold
- `tickets/{ticketId}` — owner, event, ticket type, status and check-in state
- `event-posters/{uid}/{fileName}` — uploaded poster images

## Notes

No separate Express server is required for the included MVP. Firebase Authentication, Firestore and Storage are accessed directly from the browser under the deployed security rules. Payments require trusted server-side code and are intentionally left disconnected rather than simulated.
