# ticketR — Render + Firebase Auth + MongoDB + Cloudinary + Paystack

ticketR is a Creovah product. The app is served by a Node.js web service on Render; the same service hosts the static frontend and `/api` backend.

## Deploy to Render

1. Push this project to GitHub.
2. In Render, create a **New → Web Service** and connect the `zibvh/ticketr` repository (or your fork).
3. Use these settings:
   - Runtime: Node
   - Build command: `npm install && npm run build`
   - Start command: `npm start`
   - Health check path: `/health`
4. Add the environment variables listed below in the Render service's **Environment** tab. Do not put server secrets in frontend files.
5. Deploy. Confirm `/health` returns `{"ok":true,"service":"ticketR"}` and the homepage loads.

`render.yaml` contains a Blueprint configuration with the same build, start, health-check and environment-variable setup. The free plan may spin down after inactivity.

## Environment variables

- `FIREBASE_SERVICE_ACCOUNT_JSON` — Firebase project URL
- `FIREBASE_SERVICE_ACCOUNT_JSON` — Firebase anon/publishable key used by the backend to validate sessions
- `MONGODB_URI` — MongoDB connection string only; do not append the database name
- `MONGODB_DB` — `ticketr`
- `CLOUDINARY_CLOUD_NAME`
- `CLOUDINARY_API_KEY`
- `CLOUDINARY_API_SECRET`
- `PAYSTACK_SECRET_KEY` — use the test secret key while testing
- `TICKET_ACCESS_SECRET` — optional long random string for signing private ticket links
- `RESEND_API_KEY` — optional ticket email delivery
- `TICKETR_FROM_EMAIL` — optional verified Resend sender address
- `PLATFORM_EMAIL` — your address for a notice on each paid sale (needs the two above)

`public/js/config.js` still contains the Firebase public project URL/key and Paystack public key. Those are browser-visible by design; never put a service-role key or secret key there.

## Configure Firebase

1. Enable Email and Google providers in Firebase Authentication.
2. Set the Site URL to your Render URL.
3. Add the Render URL and `/html/auth-callback.html` to Authentication → URL Configuration → Redirect URLs.

## Paystack webhook (required)

In Paystack Settings → API Keys & Webhooks, set the webhook URL to:

`https://ticketr.onrender.com/api/paystack-webhook`

Test and live mode each have their own webhook URL. The backend verifies the signature using `PAYSTACK_SECRET_KEY`.

## API and hosting

- Frontend API requests use the same-origin `/api` endpoint.
- The Node server adapts HTTP requests to the existing API handler; ticketing, payment, organizer, admin and authentication logic remains in `server/api.mjs`.
- `/health` is a lightweight Render health-check endpoint.
- Static pages and assets are served from `public/`.

## Data and services

- Firebase: authentication
- MongoDB Atlas: profiles, events, tickets and payment references
- Cloudinary: event poster uploads, signed by the backend
- Paystack: checkout, payment verification and split settlements
- Resend: optional ticket email delivery

Existing users and data remain in their existing services; this hosting migration does not migrate or delete them. Test with Paystack test mode and test accounts before using live payments.

## Account roles

New accounts choose one role during onboarding:
- **Event organizer:** browse and buy tickets, view tickets, edit profile, create/manage events, see event ticket sales/attendees, and check in tickets.
- **Event goer:** browse events, buy tickets, view only their own tickets, and edit their profile. Organizer controls are not shown and protected API actions reject attendee accounts. Existing roles cannot be changed through profile editing or by submitting onboarding again.

## Payments

Paid ticket checkout is initialized by the backend using `PAYSTACK_SECRET_KEY`, then redirected to Paystack-hosted checkout. The callback verifies the transaction server-side before issuing a ticket. The public Paystack test key is included in `public/js/config.js` for frontend configuration; hosted checkout does not expose or require the secret key in the browser.

## Email delivery is optional

Ticket creation and checkout do not depend on Resend or any email API. If `RESEND_API_KEY` / `TICKETR_FROM_EMAIL` are missing or email delivery fails, ticketR still issues the tickets and displays them in the browser.

## Admin dashboard

Sign in at `/html/admin-login.html`. To make yourself an admin, update your account's `role` to `admin` in the MongoDB Atlas `ticketr.users` collection. Sign up and finish onboarding first. Admin accounts cannot buy tickets.

Admins can see platform totals, cancel or restore events, switch users between attendee and organizer, mark refunds as done, and suspend, block or remove users. Refunds themselves are made in Paystack.

## Organizer bank accounts

Organizers add a payout account on their profile page. It is confirmed through Paystack with `PAYSTACK_SECRET_KEY`.

## How money is split

Each payment uses a Paystack subaccount for the organizer. ticketR keeps 2% of the order, plus NGN 100 for the first ticket and NGN 100 / 3 for each extra ticket. Paystack's charge comes out of the organizer's share (`bearer: 'subaccount'`). Organizers must add a bank account before selling paid tickets.

In Paystack test mode, the sample account is 1000000001 with bank code 057 (Zenith).

## Firebase Authentication setup

1. In Firebase Console, open project `ticketr-7bb46`.
2. Open Authentication and enable Email/Password and Google sign-in.
3. Add your deployed website domain (for example `ticketr.run.place`) under Authentication → Settings → Authorized domains.
4. In Project settings → Service accounts, create a private service-account key.
5. Add the full JSON contents as the Render environment variable `FIREBASE_SERVICE_ACCOUNT_JSON`. Keep this value on the server only; never put it in the public website files.

The Firebase web app settings are already in `public/js/config.js`. The backend verifies Firebase sign-in tokens before allowing account and organiser actions.


### Nigerian bank account lookup


### Bank prediction

The organiser bank-entry screen loads Blockroll's published
[`nuban-prediction` v1.2.0](https://www.npmjs.com/package/nuban-prediction)
package in the browser and filters its predictions to Paystack-supported banks.
A bundled browser adapter of the same upstream algorithm is used if the package CDN
is unavailable. Paystack remains responsible for account-name resolution and
organiser subaccount creation. No NUBAPI token is used.

## Server layout
- `server/api.mjs` — checks who is calling, then passes the request on
- `payments` (checkout, webhook, fees), `discounts`, `events`, `admissions` (tickets, check-in, earnings), `account`, `bank`, `admin`, `data`
- `core` (database, Paystack, shared helpers), `indexes`, `mail`, `tickets`

## Discount codes
Organisers add codes on the manage event page: 1–90% off, lasting 2 to 60 days. The discount is taken off before ticketR's fee.
