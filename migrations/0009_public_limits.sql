-- How often each client address called a group of Podbay's own public routes in its current
-- window (issue #10; workers/auth/public-limits.ts). `key` is an HMAC under the instance secret
-- over the group and the address, so no address is stored. `ends_at` is when the window ends, in
-- milliseconds since 1970; a row whose window ended is no longer read and is deleted when a new
-- window starts. Nothing here is mail or an account, and the table can be emptied at any time.

create table "public_limits" (
	"key" text not null primary key,
	"ends_at" integer not null,
	"count" integer not null
);

create index "public_limits_ends_idx" on "public_limits" ("ends_at");
