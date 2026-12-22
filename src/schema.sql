-- One row per customer. The phone number decides who is who, so repeats never create a second person.
CREATE TABLE IF NOT EXISTS contacts (
  id serial PRIMARY KEY, phone text NOT NULL UNIQUE, name text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now());

-- The database itself refuses two live bookings that overlap. Cancelled ones are ignored.
CREATE TABLE IF NOT EXISTS bookings (
  id serial PRIMARY KEY, contact_id int NOT NULL REFERENCES contacts(id), chat_id text NOT NULL,
  slot tstzrange NOT NULL CHECK (NOT isempty(slot)),
  status text NOT NULL DEFAULT 'confirmed' CHECK (status IN ('confirmed','cancelled')),
  CONSTRAINT no_double_booking EXCLUDE USING gist (slot WITH &&) WHERE (status = 'confirmed'));

-- Where each chat is up to, so a clash or a restart does not lose the conversation.
CREATE TABLE IF NOT EXISTS sessions (
  chat_id text PRIMARY KEY, step text NOT NULL DEFAULT 'name', data jsonb NOT NULL DEFAULT '{}');

-- Chat apps can deliver one message twice. The saved reply is returned; the work is not repeated.
CREATE TABLE IF NOT EXISTS messages (
  update_id text PRIMARY KEY, reply jsonb);

-- Waiting list for the CRM. One row per contact, so retries do not create duplicates.
CREATE TABLE IF NOT EXISTS crm_queue (
  contact_id int PRIMARY KEY REFERENCES contacts(id), version int NOT NULL DEFAULT 1, sent_version int NOT NULL DEFAULT 0);

-- People who asked for a person. Nothing reads this yet: a real setup must alert staff.
CREATE TABLE IF NOT EXISTS handovers (
  id serial PRIMARY KEY, chat_id text NOT NULL, message text NOT NULL, created_at timestamptz NOT NULL DEFAULT now());
