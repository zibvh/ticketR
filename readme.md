# ticketR — Netlify + Supabase Auth + MongoDB + Cloudinary + Paystack

## Deploy to Netlify
- Base directory: leave blank
- Build command: leave blank (static frontend; Netlify bundles the function)
- Publish directory: `public`
- Functions directory: `netlify/functions` (already configured in `netlify.toml`)

## Configure Supabase
1. Enable Email and Google providers in Supabase Authentication.
2. Set the Site URL to your deployed Netlify URL.
3. Add the deployed URL and `/html/auth-callback.html` to Authentication → URL Configuration → Redirect URLs.
4. In `public/js/config.js`, set the Supabase project URL and public anon/publishable key. The frontend key is public; never put a service-role or secret key there.

## Netlify environment variables
Add these separately (one variable per entry):
- `SUPABASE_URL` — project URL
- `SUPABASE_ANON_KEY` — public anon/publishable key (same key value used by the frontend)
- `MONGODB_URI` — MongoDB connection string only; do not append the database name
- `MONGODB_DB` — `ticketr`
- `CLOUDINARY_CLOUD_NAME`
- `CLOUDINARY_API_KEY`
- `CLOUDINARY_API_SECRET`
- `PAYSTACK_SECRET_KEY` — test secret key for test checkout

Never put MongoDB, Cloudinary, or Paystack secret values in frontend files or Git.

## Paystack webhook (required)
In the Paystack dashboard, open Settings > API Keys & Webhooks and set the Webhook URL to:

`https://YOUR-SITE.netlify.app/api/paystack-webhook`

Test and live mode each have their own webhook URL. It uses `PAYSTACK_SECRET_KEY` to check the signature, so no new variable is needed.

Payments that cannot be fulfilled (sold out, event cancelled) are marked `needs_refund` in the `paymentReferences` collection. Refund those from Paystack.

Optional: set `TICKET_ACCESS_SECRET` to a long random string for signing private ticket links.

## Account roles
New accounts choose one role during onboarding:
- **Event organizer:** browse and buy tickets, view tickets, edit profile, create/manage events, see event ticket sales/attendees, and check in tickets.
- **Event goer:** browse events, buy tickets, view only their own tickets, and edit their profile. Organizer controls are not shown and protected API actions reject attendee accounts. Existing roles cannot be changed through profile editing or by submitting onboarding again.

## Payments
Paid ticket checkout is initialized by the Netlify function using `PAYSTACK_SECRET_KEY`, then redirected to Paystack-hosted checkout. The callback verifies the transaction server-side before issuing a ticket. The public Paystack test key is included in `public/js/config.js` for frontend configuration; hosted checkout does not expose or require the secret key in the browser.

## Data and services
- Supabase: authentication only
- MongoDB Atlas: profiles, events, tickets and payment references
- Cloudinary: event poster uploads, signed by the backend
- Netlify Functions: authenticated API, Paystack initialize/verify and organizer actions

Existing Firebase users and data are not automatically migrated. Test with Paystack test mode and test accounts before using live payments.


### Email delivery is optional
Ticket creation and checkout do not depend on Resend or any email API. If `RESEND_API_KEY` / `TICKETR_FROM_EMAIL` are missing or email delivery fails, ticketR still issues the tickets and immediately displays them in the browser. Buyers can download each ticket as a PNG image, use the device share sheet (including WhatsApp where installed), or share via WhatsApp/email links. Each attendee receives an individual ticket.

## Admin dashboard
Sign in at `/html/admin-login.html` (Google, or email and password). Admins are turned away from the normal sign-in. To make yourself an admin: in MongoDB Atlas, open the `ticketr` database, `users` collection, find your account and set `role` to `admin`. Sign up and finish onboarding first. Admin accounts cannot buy tickets.

Admins can see platform totals, cancel or restore events, switch users between attendee and organiser, and mark refunds as done. Refunds themselves are made in Paystack.

Admins can also suspend (view only), block (no access, events off sale) or remove users. Remove erases the name and email on the profile and keeps ticket and payment records; the login itself remains in Supabase (delete it under Authentication > Users if needed). Admin accounts cannot be changed from the dashboard.

## Organiser bank accounts
Organisers add a payout account on their profile page. It is confirmed through Paystack with `PAYSTACK_SECRET_KEY`. Admins see it under Users. 

### How money is split
Each payment uses a Paystack subaccount for the organiser. ticketR keeps 2% of the order, plus NGN 100 for the first ticket and NGN 100 / 3 for each extra ticket (`platformFee` in `api.mjs`). Paystack's charge comes out of the organiser's share (`bearer:'subaccount'`; remove it to pay the charge yourself). Paystack settles both sides to their banks. Organisers must add a bank account before selling paid tickets.

In test mode, Paystack's sample account is 1000000001 with bank code 057 (Zenith).
