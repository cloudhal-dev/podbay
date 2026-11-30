-- A recovery address outside Podbay, and links mailed there to choose a new password (ADR-0042).
--
-- `recovery_addresses`: one optional address for each account, set by the person alone. It does
-- nothing until `proven_at` is set, by a code mailed to it and typed in the app. `unreachable_at`
-- is set when the sending service refused a mail to it for a reason of the recipient; the person
-- sees that and proves it again or gives another.
create table "recovery_addresses" (
	"user_id" text not null primary key references "user" ("id") on delete cascade,
	"address" text not null,
	"proven_at" text,
	"unreachable_at" text
);

-- The codes that prove an address: eight digits, fifteen minutes, five tries. Only an HMAC of the
-- code under the instance secret is kept. A new code ends the ones before it (the newest row is
-- the one that counts); the rows of a day are how many proving mails the account was sent.
create table "recovery_proofs" (
	"id" text not null primary key,
	"user_id" text not null references "user" ("id") on delete cascade,
	-- The address the code was mailed to: only that address is proved by it.
	"address" text not null,
	"code_hash" text not null,
	"expires_at" text not null,
	"tries" integer not null default 0,
	"created_at" text not null
);

create index "recovery_proofs_user_idx" on "recovery_proofs" ("user_id", "created_at");
create index "recovery_proofs_created_idx" on "recovery_proofs" ("created_at");

-- The links to choose a new password. The token is 256 random bits and only its SHA-256 digest
-- is kept; a link works once, for thirty minutes, and a newer one ends the older. The rows of a
-- day are how many reset mails the account was sent, and those of an hour the instance's. Removing
-- or changing the address, and a recovery link, end the links that wait.
create table "resets" (
	"id" text not null primary key,
	"user_id" text not null references "user" ("id") on delete cascade,
	-- The recovery address the link was mailed to: it works only while that is still the
	-- person's proved address.
	"address" text not null,
	"token_hash" text not null unique,
	"created_at" text not null,
	"expires_at" text not null,
	"used_at" text,
	"revoked_at" text
);

create index "resets_user_idx" on "resets" ("user_id", "created_at");
create index "resets_created_idx" on "resets" ("created_at");
