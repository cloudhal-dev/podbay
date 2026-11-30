-- A person's templates (ADR-0025): saved texts of their own, put into a message from the writing
-- window's menu. One row for each template; `id` is made by the Worker. This is the first free
-- text of a person in the accounts database: their own words, not mail anyone sent them, and no
-- file, no picture of a message and no subject. Every query names the session's person, and the
-- rows go with the account.
--
-- A name is unique for its person without regard to case, in every alphabet. `name_key` is the
-- name in the form the Worker compares names in (NFC, then lower case: `nameKey` in
-- shared/templates.ts), written with the name on every insert and rename; the unique index on it
-- decides, also between two requests at once. SQLite's own `lower()` folds only the letters of
-- English, so it is not used.

create table "user_templates" (
	"id" text not null primary key,
	"user_id" text not null references "user" ("id") on delete cascade,
	"name" text not null,
	"name_key" text not null,
	"html" text not null,
	"created_at" text not null,
	"updated_at" text not null
);

create unique index "user_templates_name" on "user_templates" ("user_id", "name_key");
