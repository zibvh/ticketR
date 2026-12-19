# ticketR — Vercel + Firebase + Paystack

## Architecture

- **Vercel:** serves the website from `public/` and runs the Express API.
- **Firebase Authentication:** email/password and Google identity (configured in Firebase).
- **Cloud Firestore:** user profiles, events and tickets.
- **Firebase Storage:** event poster uploads.
- **Paystack:** checkout and server-side transaction verification.

The Firebase client configuration is in `public/js/firebase.js`. The Paystack secret key and Firebase Admin service-account JSON must only be stored as Vercel environment variables.

## Deploy to Vercel

1. Push this project to a Git repository, or deploy with the Vercel CLI.
2. Import the repository in Vercel.
3. Set the project root to the folder containing `package.json` and `server.js`.
4. Vercel detects the Express app automatically. No build command or output directory is required.
5. Add the environment variables below and redeploy.

Vercel serves static files from `public/` through its CDN. The Express app handles `/api/payments/*` and `/health`.

## Vercel environment variables

Set these in **Vercel → Project → Settings → Environment Variables**:

- `NODE_ENV` = `production`
- `APP_URL` = your production Vercel URL, e.g. `https://your-project.vercel.app`
- `PAYSTACK_PUBLIC_KEY` = your Paystack public test key (`pk_test_...`)
- `PAYSTACK_SECRET_KEY` = your Paystack secret test key (`sk_test_...`)
- `FIREBASE_SERVICE_ACCOUNT` = the complete Firebase Admin service-account JSON, pasted as the value

Do not put `PAYSTACK_SECRET_KEY` or the service-account JSON in `public/`, browser JavaScript, Git, or a public ZIP. Do not commit `.env` files.

## Firebase setup

1. In Firebase Authentication, enable Email/Password and Google sign-in.
2. Add your Vercel production domain (for example `your-project.vercel.app`) under Authentication → Settings → Authorized domains.
3. Ensure Firestore and Storage are enabled.
4. Deploy the included rules and indexes if they match your intended production policy:

```bash
firebase login
firebase use YOUR_FIREBASE_PROJECT_ID
firebase deploy --only firestore:rules,firestore:indexes,storage
```

The Firebase web app configuration is already in `public/js/firebase.js`; verify it matches your Firebase project before deploying.

## Paystack setup

Use test keys first. Configure `APP_URL` to the Vercel production URL so Paystack returns to:

`https://YOUR-PROJECT.vercel.app/html/payment-success.html`

The backend verifies the transaction with Paystack using the secret key, checks the authenticated Firebase user, currency and ticket price against Firestore, and then creates the ticket.

Before a public launch, add a Paystack webhook and reconciliation process. The current browser-return verification flow does not automatically issue a ticket if a customer pays but never returns to the callback page. Also plan a safe support/refund process for the rare case where payment succeeds but the ticket allocation sells out before verification.

## Local development

```bash
npm install
npm run dev
```

Open `http://localhost:3000`. The health endpoint is `http://localhost:3000/health`.

## Important

The uploaded source archive did not include the Google sign-in buttons or the onboarding page discussed earlier. This migration keeps the uploaded source intact rather than pretending those features were present. They need to be merged into this Vercel-ready version separately.


## Authentication flow

- Email/password sign-up creates the Firebase Auth account and sends the user to `public/html/onboarding.html`.
- Google sign-in uses Firebase `GoogleAuthProvider` and `signInWithPopup`.
- If the Google user has no Firestore `users/{uid}` profile, they are treated as a new user and sent to onboarding.
- Existing Google users with a profile go to the dashboard.
- Onboarding lets a new user choose attendee or organizer. Organizer selection activates the organizer role, then sends them to the dashboard.
- Landing-page selling links now go to login rather than opening the event form directly.

In Firebase Console, ensure Google is enabled under Authentication → Sign-in method and add the deployed Vercel domain under Authentication → Settings → Authorized domains.
