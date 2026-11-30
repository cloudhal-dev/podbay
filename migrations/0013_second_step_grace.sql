-- Owners and administrators must have the authenticator app (ADR-0041). A person who must and
-- does not is held: the guard lets them reach only the way to set it up. Those who already were
-- owners or administrators when this was deployed are spared for seven days (decision 10): one
-- row each, written here, with the moment the grace ends. Nothing else ever writes to this table,
-- so a person made an owner or an administrator later, the first owner of a new instance and a
-- person whose account was recovered have no row and no grace. The row is deleted when the person
-- turns the app on (workers/auth/second-step.ts), and goes with the account.
--
-- `until` is an ISO 8601 time in UTC with milliseconds, the form the Worker writes and compares.

create table "second_step_grace" (
	"user_id" text not null primary key references "user" ("id") on delete cascade,
	"until" text not null
);

insert into "second_step_grace" ("user_id", "until")
select r."user_id", strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '+7 days')
from "instance_roles" r
join "user" u on u."id" = r."user_id"
where r."role" in ('owner', 'admin') and coalesce(u."twoFactorEnabled", 0) = 0;
