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


## Ticket delivery and live entry codes
Set these additional Netlify environment variables before enabling ticket purchases:
- `RESEND_API_KEY` — Resend API key for sending attendee ticket emails.
- `TICKETR_FROM_EMAIL` — a sender address verified in Resend, for example `tickets@yourdomain.com`.

Each attendee email receives an individual ticket link. The ticket page rotates its QR and 12-character manual entry code every 30 seconds. The organizer check-in desk accepts only the current live code and marks a ticket checked-in after one successful use. Ticket emails require a verified sender domain in Resend.

Purchases collect a name and email for every attendee. “Buy for myself” starts with one attendee; “Buy for others” allows adding attendees up to the available quantity for the selected ticket type. Paid purchases are verified server-side with Paystack before individual tickets are issued.


### Email delivery is optional
Ticket creation and checkout do not depend on Resend or any email API. If `RESEND_API_KEY` / `TICKETR_FROM_EMAIL` are missing or email delivery fails, ticketR still issues the tickets and immediately displays them in the browser. Buyers can download each ticket as a PNG image, use the device share sheet (including WhatsApp where installed), or share via WhatsApp/email links. Each attendee receives an individual ticket.


## Ticket collection and recovery
- After purchase, the ticket page presents every ticket issued in that purchase as a vertically scrollable collection.
- Each ticket has individual image download, WhatsApp, email and native share actions.
- The collection can be downloaded as a ZIP of individual ticket PNGs.
- Ticket records remain stored server-side; the purchaser can return through their ticketR account. Private attendee access links contain a random secret and should be treated like credentials.
- QR payloads refresh independently without replacing the page or resetting scroll. The permanent entry code remains unchanged until check-in.
- Browser back/forward navigation and session scroll restoration are supported. Users should still save their ticket files or links.
- Email delivery is optional and does not determine whether a ticket is issued.


## Brand and social metadata
- Added ticketR SVG logo and favicon under public/assets.
- Added Open Graph and Twitter large-image metadata to public HTML pages, using the ticketR social image.
- Public event discovery remains browsable without an account; checkout requires sign-in before ticket reservation/payment. Purchases are associated with the buyer's account.


## Official ticketR logo
The supplied ticketR logo artwork is used for the site header, favicon, Apple touch icon, and social preview. The source artwork is stored at `public/assets/ticketR-social.png`; the tightly cropped header/favicon version is `public/assets/ticketR-logo.png`.
