-- A person's templates (ADR-0025): saved texts of their own, put into a message from the writing
-- window's menu. One row for each template; `id` is made by the Worker. This is the first free
-- text of a person in the accounts database: their own words, not mail anyone sent them, and no
-- file, no picture of a message and no subject. Every query names the session's person, and the
-- rows go with the account.
--
-- A name is unique for its person without regard to case. The index holds that for the letters
-- `lower()` folds; the Worker compares the others before it writes (workers/auth/templates.ts).

create table "user_templates" (
	"id" text not null primary key,
	"user_id" text not null references "user" ("id") on delete cascade,
	"name" text not null,
	"html" text not null,
	"created_at" text not null,
	"updated_at" text not null
);

create unique index "user_templates_name" on "user_templates" ("user_id", lower("name"));
