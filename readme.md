# ticketR — Netlify + Supabase Auth + MongoDB + Cloudinary

## Setup
1. Create a Supabase project. In Authentication, enable Email and Google providers. Set the Site URL to your Netlify URL and add the deployed URL plus `http://localhost:8888/**` to Redirect URLs.
2. Edit `public/js/config.js` with the Supabase project URL and publishable key. These are public client settings; never put a service-role key here.
3. Create a MongoDB Atlas cluster and database named `ticketr`. Create a database user and allow network access for Netlify (for a first test you may use `0.0.0.0/0`, then tighten access if your deployment supports stable egress).
4. Create a Cloudinary account.
5. In Netlify → Site configuration → Environment variables, add:
   - `SUPABASE_URL`
   - `SUPABASE_PUBLISHABLE_KEY`
   - `MONGODB_URI`
   - `MONGODB_DB` (use `ticketr`)
   - `CLOUDINARY_CLOUD_NAME`
   - `CLOUDINARY_API_KEY`
   - `CLOUDINARY_API_SECRET`
   - `PAYSTACK_SECRET_KEY` (only needed when paid checkout is implemented)

   `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY` are also used by the function for token verification.
6. Deploy this folder to Netlify. For local development run `npm install` then `npm run dev`.

## Architecture
- Netlify serves the existing static ticketR interface and the serverless API.
- Supabase is used for authentication only.
- MongoDB stores user profiles, events and tickets.
- Cloudinary stores event posters; uploads are signed by the server.
- Paystack secret is reserved as a server-side environment variable. Paid checkout is not yet implemented in this build; the existing interface labels paid checkout as unavailable.

## Important
This build wires signup/login/Google OAuth, onboarding, event listing, event publishing, free ticket reservation, dashboards and organizer check-in to the new API. Existing Firebase accounts/data do not automatically migrate. The app's legacy check-in flow is retained; secure single-use check-in should be upgraded to an atomic server endpoint before public launch. Do not publish secrets or commit `.env`.
