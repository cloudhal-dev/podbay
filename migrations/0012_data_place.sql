-- Where an instance's data rests, and how a mailbox's object is named (ADR-0029).
--
-- `instance_settings` is the instance's own settings, one row a key (the table ADR-0027 names;
-- this record builds it first). Its first key is `data_place`: the place the instance was set up
-- in (`none`, `eu`, `us` or `fedramp`), written when the first owner is made, or as `none` at the
-- first request of an instance set up before, and changed by no route.
--
-- `mailboxes.object_name` is the name the mailbox's Durable Object, and its assistant's, are
-- reached by. A mailbox made from now on has its own id there, so its object says nothing of
-- its address and a mailbox made again at an old address is a new object. A row made before has
-- none, which means the object named after its address, as before; no row is rewritten.

create table "instance_settings" (
	"key" text not null primary key,
	"value" text not null,
	"updated_at" text not null,
	"updated_by" text references "user" ("id") on delete set null
);

alter table "mailboxes" add column "object_name" text;

create unique index "mailboxes_object_name_idx" on "mailboxes" ("object_name");
