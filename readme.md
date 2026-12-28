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
