# Booking demo
Stops double bookings, keeps the chat going after a clash, and avoids duplicate CRM contacts.

Run: `npm install`, `npm test`, `npm start`, then open http://127.0.0.1:4173

Limits: this is Node.js code, not an n8n workflow. Telegram and a real CRM are not connected.
PGlite is real Postgres on a single connection, so requests take turns. Test on a Postgres server with many connections before real use.
The chat trusts whatever phone number is typed, so a stranger could book under someone else's number. It cannot rename the saved customer.
Requests for a person are saved, but nobody is alerted yet. Bookings open 90 days ahead. Fixed one-hour visits, 9:00-17:00 India time, one calendar.
Built with AI coding tools.
