# Juhudi Farm — online shop, ordering & admin

Farm machinery shop for **Juhudi Farm** (Mlolongo, Nairobi): a fast mobile-friendly storefront, ordering in the
app or via WhatsApp, **Lipa Mdogo Mdogo** (pay in instalments), and an admin panel to manage products, images,
orders, payments, customers and site settings. Data lives in **PostgreSQL on Neon**; product images on **Cloudinary**.

## What's inside

```
agr/
├─ src/                 Backend (Node + Hono + Drizzle ORM)
│  ├─ db/               Database schema, connections, seed
│  ├─ lib/              Shared helpers (phone numbers, settings, CSV, order references)
│  └─ server/           HTTP app, auth, admin API, services (orders, instalments, catalogue), storage, SMS/email
├─ admin/               Admin panel (React + Vite), served at /admin
├─ storefront/          Shop source (src/) and the build tools that produce public/
├─ public/              Built shop (HTML, JS, CSS, images, fonts), served at /
├─ templates/           Handlebars templates for every SMS, email, WhatsApp order text and the invoice
├─ data/catalog.json    Product catalogue used to seed the database
├─ drizzle/             Database migrations
├─ scripts/             Command-line tools (migrate, seed, create admin, upload images…)
├─ tests/               Database, API, template and full browser tests
└─ .github/workflows/   CI: type-check, tests, admin build; migrations on main
```

## Quick start (your computer)

Requirements: **Node.js 20+**. For the shop build and browser tests also **Python 3.10+** and **Google Chrome**.

```bash
npm install
cp .env.example .env          # then fill in what you have (everything works locally without it)
npm run build                 # builds the admin panel
npm run admin:create -- --email you@example.com --name "Your Name" --password "a-long-password"
npm run dev                   # http://127.0.0.1:8080  (admin: /admin)
```

With an empty `.env` the server uses a **local database** in `.local-db/` (created and filled with the catalogue
automatically), saves images in `uploads/`, and prints SMS/emails in the terminal instead of sending them.

## Going live

1. **Neon** — create a project, copy the *pooled* connection string to `DATABASE_URL` and the *direct* one to
   `DATABASE_URL_UNPOOLED`, then run `npm run db:migrate` and `npm run db:seed`.
   Later, `npm run db:seed` only adds categories and products that are new in `data/catalog.json`; it never changes
   products already in the shop, so prices and edits made in the admin are safe.
2. **Cloudinary** — fill `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET`, then run
   `npm run images:upload` once to copy the existing product photos (including those hosted on other websites).
3. **Login security** — set `BETTER_AUTH_SECRET` (see `.env.example` for a command that generates one).
4. **SMS (optional)** — Africa's Talking keys in `AT_USERNAME` / `AT_API_KEY`; set `ORDER_ALERT_PHONES`.
5. **Host** — any Node host (Render, Railway, Fly.io, a VPS). Build command `npm ci && npm run build`,
   start command `npm start`, and set `NODE_ENV=production`, `BASE_URL=https://your-domain` plus the keys above.
6. In the admin panel → **Site settings**, check the **WhatsApp number for orders** (0787 769 729 by default).
   Clearing it hides WhatsApp ordering in the shop.

Never commit `.env`. It is already in `.gitignore`.

## How ordering works

Customers choose one of two ways at checkout. Both save the order in **Admin → Orders** with a reference
(e.g. `JUH-261203-AB12`); staff then call the customer to confirm availability, delivery cost and payment.

- **Order on WhatsApp (no account)** — the customer fills in name, phone, delivery or pickup and payment choice.
  The order is saved first, then WhatsApp opens addressed to the shop's WhatsApp number (Admin → Site settings,
  default 0787 769 729) with the full order filled in: reference, items with prices, subtotal, delivery/pickup,
  payment plan, name and phone. The text comes from `templates/whatsapp/order.hbs`.
  Orders are tagged **WhatsApp** in the admin.
- **Order on the website (email account)** — the customer signs in, or creates an account with name, email and
  password (8+ characters), right inside checkout. The order is linked to the account, tagged **Website** in the
  admin with the account email, and listed under **My account → My orders** in the shop.
  Forgotten password: the customer calls or WhatsApps the shop; an admin sets a new one in **Admin → Users →
  Customers → Reset password** (no email service is connected, so there are no reset emails).
- **Continue with Google** — when `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` are set, customers can sign up or sign in
  with Google instead of a password (in My account and at checkout). New accounts are always *customers*. A Google
  sign-in is only joined to an existing account whose email is confirmed (staff/admins made in the admin, or earlier
  Google sign-ins); a self-made password account keeps using its password. Google addresses Google hasn't verified
  can't create accounts.
- **Customer requests** — signed-in customers send requests (price quotes, a machine they can't find, delivery
  questions) from **My account** and see whether each is handled. Staff see them with the account email in
  **Admin → Requests**, next to anonymous product call-back requests, and mark them done after calling.
- **Tracking without an account** — order number + the phone number used to order (Account → Track an order).
- **Talking to the customer** — each order in the admin has **Call customer** and **Message on WhatsApp**; the
  WhatsApp button opens a ready-made message for the order's current status (`templates/whatsapp/status/`).
- **Payments** — no online payment: staff **record payments** (M-Pesa code, cash or bank) in the admin.
- **Lipa Mdogo Mdogo** — at checkout customers choose a deposit and weekly/monthly payments and see the schedule.
  Payments recorded by staff are applied oldest-instalment-first; the order becomes *Paid* when fully paid.
  Rules (minimum deposit, longest plan, minimum order, terms) are set in Admin → Site settings.

## Admin panel

Open **/admin** (or the **Staff & admin login** link in the shop footer). Staff and admins sign in with email and
password, or with **Continue with Google** if their login email is that Google account. Signed-in staff also get an
**Open admin panel** button in the shop's My account. Customers who reach /admin are told their account can't use it.

- **Staff**: dashboard, orders (status, delivery fee, payments, invoice, WhatsApp/call the customer), products,
  photos, categories, requests. **Admins** also: users (add staff, change roles, block, reset or set passwords —
  setting a password for a Google-only customer adds a password login) and site settings, and see the activity log.
- First admin: `npm run admin:create -- --email … --name … --password …` (against the database in `.env`).
- If a session ends while the admin is open, it returns to the login screen.

## Phone app (PWA)

Customers can install the shop on their phone from the browser; no app store is involved.

- **Install card** (`public/pwa.js`): Android shows **Install**; iPhones get "Share → Add to Home Screen" steps, because
  Apple doesn't let websites open an install window. It waits while someone is typing or has a product, the cart or
  checkout open. After **Not now** it asks again after 3 days, then 7, then every 30. Ignored: after a day.
- **Installed**: never shown again on that phone (Android detects it; on iPhone the customer taps **I've added it**).
  If the app is removed later, Android may offer it again.
- **Service worker** (`public/sw.js`): only shows the offline page (`templates/pages/offline.html.hbs`). Prices, orders
  and sign-in always come from the network. Read the note at the top of the file before removing it.
- **Name, colours, shortcuts** → `public/manifest.webmanifest`. **Icons** → `npm run pwa:icons`.
- Installing needs HTTPS (or `localhost`/`127.0.0.1`).

## Everyday commands

| Command | What it does |
|---|---|
| `npm run dev` | Start the server with auto-reload |
| `npm run admin:create -- --email … --name … --password …` | Add an admin (`--role staff` for staff) |
| `npm run db:migrate` / `npm run db:seed` | Apply database changes / add missing categories and products from `data/catalog.json` (add-only: existing products and admin edits are kept; safe to re-run) |
| `npm run db:seed -- --update` | Also **overwrite** existing products' name, category, price and flags from the file (admin edits to those are lost) |
| `npm run db:generate` | Create a migration after editing `src/db/schema.ts` |
| `npm run images:upload` | Copy product photos to Cloudinary (safe to re-run) |
| `npm run storefront:build` | Rebuild `public/` after editing `storefront/src` (needs the server running and Python) |
| `npm test` | Database, API and template tests (no network needed) |
| `npm run test:e2e -- http://127.0.0.1:8090 .` | Full browser test against a running test server |
| `npm run test:layout` | Checks every screen width from 320px to 1920px |
| `npm run test:pwa -- http://127.0.0.1:8090` | Browser test of the phone app: install card, "Not now", installed, offline page |
| `npm run pwa:icons` | Remake the phone app icons after changing the logo |
| `python tests/accounts_e2e.py http://127.0.0.1:8091 .` | Browser test for Google buttons, customer requests and admin sign-in (see the file's header) |

## Changing things

- **Wording of SMS, emails, WhatsApp text, invoice** → edit `templates/*.hbs` (see `templates/README.md`).
- **Products, prices, photos, categories, contacts, location, homepage text, Lipa Mdogo Mdogo rules** → the admin panel.
- **Shop design / behaviour** → `storefront/src/` then `npm run storefront:build`.
- **Admin screens** → `admin/src/` then `npm run build`.

## Notes

- The shop is a pre-rendered build of a Lovable/TanStack Start project; `storefront/base/` holds the original
  bundle the build starts from. Edit `storefront/src`, not the files in `public/assets`.
- Products and categories live in the database once it is set up; `data/catalog.json` is only the starting data.

## Deploying on Vercel

This repository uses Vercel's Hono support. Set the Vercel project root to the repository root and keep the Framework Preset as **Hono**. The build command is `npm run build`; leave the output directory unset. The build creates `admin/dist`, which the server uses for the admin panel. Vercel's Node function entry point is `src/index.ts`; the existing `npm start` command remains for running the standalone Node server.

Add these environment variables in Vercel (Production and Preview as appropriate):

| Variable | Value |
| --- | --- |
| `DATABASE_URL` | Neon pooled PostgreSQL connection string |
| `DATABASE_URL_UNPOOLED` | Neon direct connection string; used by migration and seed scripts |
| `BETTER_AUTH_SECRET` | A randomly generated secret with at least 32 characters |
| `BASE_URL` | The canonical HTTPS production URL, such as `https://shop.example.com` |
| `STORAGE` | `cloudinary` |
| `CLOUDINARY_CLOUD_NAME` | Cloudinary cloud name |
| `CLOUDINARY_API_KEY` | Cloudinary API key |
| `CLOUDINARY_API_SECRET` | Cloudinary API secret |
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` | Optional: "Continue with Google". Redirect URI in Google Cloud: `https://<your-domain>/api/auth/callback/google` |

`CLOUDINARY_FOLDER` is optional. Vercel deployment URLs are added as trusted authentication and CSRF origins automatically, so Preview deployments can use their Vercel URL while Production uses `BASE_URL`. If `BASE_URL` is omitted, the app uses Vercel's deployment URL.

Before the first deployment, run `npm run db:migrate` and `npm run db:seed` against the intended Neon database, then create the first admin with `npm run admin:create`. Do not run migrations from the Vercel build command. Product images uploaded from Admin are stored in Cloudinary because Vercel's function filesystem is ephemeral.

Static storefront files are served from `public/`; the admin bundle and message templates are included with the Node function for its SPA fallback and server-side rendering routes. The function runs in `iad1`, near the configured Neon database region.
