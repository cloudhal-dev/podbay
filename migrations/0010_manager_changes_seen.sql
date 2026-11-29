-- How far each owner of a mailbox has read the changes to its members made by someone who was
-- not one of its owners (issue #13; workers/auth/manager-changes.ts). The changes themselves are
-- the audit rows that already exist (`membership.set`, `membership.removed` with `as: manager`);
-- this table only holds, for one owner of one mailbox, the time up to which they said they saw
-- them. A row is written by that owner's own session and by nothing else, and only moves forward.
-- No address, no role, no word of mail. The row goes with the mailbox and with the account.

create table "manager_changes_seen" (
	"mailbox_id" text not null references "mailboxes" ("id") on delete cascade,
	"user_id" text not null references "user" ("id") on delete cascade,
	"seen_up_to" text not null,
	primary key ("mailbox_id", "user_id")
);
