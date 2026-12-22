# Booking demo

[![tests](https://github.com/thirthpatel2-web/booking-demo/actions/workflows/test.yml/badge.svg)](https://github.com/thirthpatel2-web/booking-demo/actions/workflows/test.yml)

**Two customers ask for the same time at the same moment.** One gets the booking. The other is offered free times and carries on, without starting again.

![Two chats side by side. Customer A is booked for 10:00. Customer B is told the time was just taken and gets buttons for three other times.](docs/screenshot.png)

## Problems it handles

| Problem | What happens here |
|---|---|
| Two people want one slot | The database refuses the second booking, even if both arrive together |
| The chat stops after a clash | The customer picks another time and keeps the name and number they gave |
| A chat app delivers a message twice | The saved reply is sent again and nothing is booked twice |
| The same person appears twice in the CRM | One phone number is one contact, however it is typed |
| The CRM is down | The contact waits in a queue and is sent later, without duplicates |
| The server restarts in the middle of a chat | The chat continues where it stopped |

The main idea is one rule in [`schema.sql`](src/schema.sql). The database blocks overlapping bookings, so a mistake in the bot's code can't create one:

```sql
CONSTRAINT no_double_booking EXCLUDE USING gist (slot WITH &&) WHERE (status = 'confirmed')
```

One test removes this rule and shows that double bookings come back.

## Run it

You need Node.js 24.

```bash
git clone https://github.com/thirthpatel2-web/booking-demo && cd booking-demo
npm install
npm test
npm start      # then open http://127.0.0.1:4173
```

There is no database to install. The demo uses [PGlite](https://pglite.dev), which is Postgres running inside Node.js.

## What a practice check found

I tested my own demo the way I would test a client's bot, with 24 tests run 3 times each. **Seven failed.** The worst one let a stranger change a saved customer's name by typing that customer's phone number.

| | Passed | Partly fixed | Failed |
|---|---|---|---|
| First check | 17 | – | 7 |
| After fixes | 20 | 4 | 0 |

[Read the report (PDF)](docs/agent-check-report.pdf). To check a bot of your own, see [agent-launch-check](https://github.com/thirthpatel2-web/agent-launch-check).

## Before real use

- **Phone numbers are not verified.** A stranger can book under someone else's number, but can't rename the saved customer.
- **Nobody is alerted** when a customer asks for a person. The request is only saved.
- **Telegram, WhatsApp and a real CRM are not connected.** This is Node.js code, not an n8n workflow.
- It is a scripted bot with no AI model. It has one calendar, one-hour visits from 9:00 to 17:00 India time, and bookings up to 90 days ahead.
- The demo itself runs on a single database connection. An [automatic test](test/postgres.test.js) also runs the booking code on a real Postgres server: 224 slots, with 20 people asking for each one at the same moment. It caught a deadlock that the single connection had hidden, so people asking for the same slot now take turns.

## Contact

Built by Thirth Patel, a student developer in Bengaluru, with the help of AI coding tools. Email [thirthpatel2@gmail.com](mailto:thirthpatel2@gmail.com).

[MIT licence](LICENSE)
