-- What the whole instance sent (rule S8): one row for each message a mailbox handed to the
-- sending service, with an id of its own and the time in milliseconds, and nothing else. No
-- mailbox, no message, no address: deleting a mailbox frees no place and takes none of another's.
-- A row is taken in one statement that refuses when the instance's cap is reached
-- (modules/mail/worker/instance-sends.ts), and given back by its id when the service did not
-- take the message. Rows older than a day are deleted when a new one is taken.

create table "mail_send_log" (
	"id" text not null primary key,
	"at" integer not null
);

create index "mail_send_log_at_idx" on "mail_send_log" ("at");
