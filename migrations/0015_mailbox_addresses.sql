-- Every address of every mailbox (ADR-0036, decision 2): its own address and its aliases, in
-- one table whose primary key is the address, so an address is never two mailboxes'.
--
-- `own` is 1 for the mailbox's own address (the one `mailboxes.address` keeps, which stays) and 0
-- for an alias. Inbound routing reads this table (`routeInbound`), and so does the sender check,
-- at the press and when a message leaves. Making a mailbox writes its own row in the batch that
-- makes the mailbox; an alias is given and taken by someone who manages the instance.
--
-- The last four columns are what the instance has seen of an address, and nothing more (decision
-- 12): the day mail last arrived for it, the day a message last left from it, and the day and
-- the code of the last refusal of the sending service for a message from it. None of them says
-- that an address works. No word of mail and no correspondent's address is kept here.
--
-- The migration copies each mailbox's own address. Rows go with their mailbox.

create table "mailbox_addresses" (
	"address" text not null primary key,
	"mailbox_id" text not null references "mailboxes" ("id") on delete cascade,
	"own" integer not null default 0 check ("own" in (0, 1)),
	"created_at" text not null,
	"created_by" text references "user" ("id") on delete set null,
	"arrived_on" text,
	"left_on" text,
	"refused_on" text,
	"refused_code" text
);

create index "mailbox_addresses_mailbox_idx" on "mailbox_addresses" ("mailbox_id");

-- A mailbox has one own address.
create unique index "mailbox_addresses_own_idx" on "mailbox_addresses" ("mailbox_id") where "own" = 1;

insert into "mailbox_addresses" ("address", "mailbox_id", "own", "created_at", "created_by")
select "address", "id", 1, "created_at", "created_by" from "mailboxes";
