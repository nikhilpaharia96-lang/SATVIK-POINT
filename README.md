# Satvik Point — Restaurant Website + Management System

Pure vegetarian multicuisine restaurant, Jagiroad, Assam.

**Website** (`public/index.html`) — rotating food table, pre-order, menu book, offers, gallery, booking.
**Admin** (`/admin`) — bookings (confirm / cancel / WhatsApp reply), menu & prices, offers, restaurant details, password.
**Backend** — Node.js + Express + built-in SQLite (`node:sqlite`). No other database needed.

## Run locally
```bash
npm install
ADMIN_PASSWORD='choose-a-strong-password' npm start      # Node 22.13+
# site:  http://localhost:3000    admin: http://localhost:3000/admin
```
If `ADMIN_PASSWORD` is not set, a random password is printed once on first start.

## Environment variables
| Name | Purpose |
|---|---|
| `PORT` | Port (default 3000) |
| `ADMIN_PASSWORD` | Admin password, used on first start (change it later in Admin → Settings) |
| `SESSION_SECRET` | Long random string; keeps admin logins valid across restarts |
| `DB_FILE` | Path of the SQLite file — put it on a persistent disk |

## Deploy
Needs a host that runs a Node server **with a persistent disk** (Render, Railway, Fly.io, a VPS). Serverless hosts such as Vercel cannot keep a SQLite file. Serve over HTTPS (login cookie becomes `Secure` automatically behind a proxy).

## What is secured
- Passwords hashed with scrypt; signed, HttpOnly, SameSite=Strict session cookie; login rate-limited.
- Booking prices are always recalculated on the server from the menu — the browser's prices are never trusted.
- All inputs validated and length-limited; admin output is HTML-escaped.

## Notes
- Prices in `seed.json` are starting estimates — edit them in Admin → Menu.
- Bookings are *requests* until you confirm them. Customers still get the WhatsApp message if you set the WhatsApp number in Admin → Settings.
- Not included yet: online payment, table-floor layout, staff roles, image upload (menu images use URLs), SMS/email notifications.
