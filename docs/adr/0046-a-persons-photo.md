# ADR-0046: A person may have a photo, made small in their browser, kept in R2 and seen only on their instance

- Status: **Proposed**
- Date: 2026-12-28
- Proposed by: the coding agent, with the account area (`/account`), which shows a person's initials
- Sources: read on 2026-12-28 on the branch of the account area and listed at the end. No platform fact is relied on beyond what the repository already uses. Nothing of this record is built.

## Context

A person now has an account area and a menu in every top bar, both with a disc of their initials. People expect to put a photo there. A photo is a new persisted format (rule D12): bytes a person sends, a key they rest under, and a route that serves them to others. So it needs a decision before code.

## Findings

- **The accounts table has a column for a picture already**: Better Auth's `user.image`, any string, meant for an address. Nothing in Podbay writes or shows it, and `/update-user`, the one endpoint that would set it, is refused since a name has its own route.
- **Objects in R2 are named from a mailbox's row** (ADR-0029; `modules/mail/worker/lib/storage-keys.ts`): `{mailbox id}/raw/…`, `/file/…`, `/export/…`. A person has no prefix today.
- **The page's policy** lets an `<img>` load from the app's own origin (`img-src 'self'`), so a photo needs no change of it. It also allows `https:`, for the remote images of a message the reader asked for: an address of a photo elsewhere would load, and tell that host who looks at whom.
- **Reading a picture's first bytes** exists (ADR-0028; `modules/mail/shared/picture-signatures.ts`), as mail's own code. A package or the shell uses it only through mail's entry.
- **The Worker decodes no picture**, and has nothing that could: a decoder is a dependency (B9) that would read hostile bytes.
- **Nothing deletes an account today**, and the export of ADR-0032 is of a mailbox, not of a person.

## Options

| | Option | For | Against |
|---|---|---|---|
| A | Initials only, as now | Nothing to keep, serve or delete | What people expect is missing |
| B | An address of a picture elsewhere, in `user.image` | No bytes to keep | Every look at a list of people tells another host; the picture can change after it was seen |
| C | **Bytes in the instance's R2, one small picture a person** | On the instance only; one size; easy to delete | A new key, a new route and bytes from a person |
| D | Bytes in the accounts database | One place, goes with the row | Pictures in the database that every request asks first |

## Decision

Option C. Four questions are the lead's; each has the option this record recommends.

### Questions only the lead can answer

1. **Is a photo wanted at all in this phase?** (a) **Yes** (recommended). (b) Initials stay, and this record is closed.
2. **Who sees it?** (a) **Everyone with a session on the instance who can already see the person's name: in the list of people, among a mailbox's members, and themselves** (recommended). (b) The person alone.
3. **May an owner or administrator remove someone's photo?** (a) **Yes, remove and never set, with an audit row** (recommended): someone must be able to take down a picture that should not be there. (b) No.
4. **Does a photo leave the instance with mail?** (a) **No, never** (recommended). (b) A record of its own, later.

### What is kept, and where

5. **One object for each person, in the instance's bucket**, under `person/{32 hex}`: a random name, new at every change, made by one maker beside the others and read only from the person's row. No id, name or address of a person is in it. A new table `user_photos` (person, key, kind, time) points at it and goes with the account. `user.image` stays unused.
6. **Kinds: WebP or JPEG. Size: at most 64 KiB, 256 by 256 pixels.** Never SVG, never an animation.
7. **The browser makes the small picture.** The person chooses a file of a plain kind (PNG, JPEG, WebP) of at most 20 MiB; the app cuts it to a square, draws it at 256 by 256 and encodes it anew, so what is sent has none of the file's metadata (a place, a device). The file itself is never sent.
8. **The Worker does not encode it again and says so.** It reads at most 64 KiB, and takes the bytes only when they begin as the declared kind does. Someone who calls the route directly can therefore keep bytes that only begin like a picture, or that carry metadata: their own, seen as a broken picture at worst.

### Who asks for it, and how it is served

9. **Three routes for oneself, right `session`:** set (`PUT`), remove (`DELETE`) and read (`GET /api/v1/me/photo`). The person is the session's; no id is in the path. No fresh proof, since a photo gives no access.
10. **One route to see another's** (question 2, option a): `GET /api/v1/users/:userId/photo`. Whoever manages the instance may ask for anyone; another person only for someone they share a mailbox with. Everyone else gets 404, the same as for a person without a photo.
11. **It is served as** the kind that was kept, with `nosniff`, a content policy that allows nothing, `Cross-Origin-Resource-Policy: same-origin` and `Cache-Control: private, no-cache` with an `ETag`, so a removed photo is gone at the next look. The page's content policy does not change.
12. **The initials stay** as what is shown without a photo, while it loads and when it fails. The photo is decoration: the name is always written beside it.

### Leaving

13. **Removed at once.** A change or a removal takes the photo out of the row's use first, then deletes the object; the row keeps the old key until that object is gone, so a deletion that failed is tried again at the next change. When accounts can be deleted, the photo goes in the same step, before the row.
14. **An export of a mailbox holds no photo.** The person downloads their own from the account area.
15. **The audit log** says that a photo was set or removed, by whom and whose, and nothing about the picture.

## Security: the boundaries it touches

- **B3:** a person changes their own and no other; the refusals of decision 9 and 10 get tests in the Workers runtime (no session, another origin, a held owner, someone without a shared mailbox, a wrong kind, a body over the limit).
- **B2:** hostile bytes are drawn by the browser's decoder in the page, as in ADR-0028, for two kinds and 64 KiB. This is the one risk that stays.
- **Storage names:** a key is never made from a request; `pnpm static storage` learns the new shape.

## Persisted formats, routes and names (rule D12)

The table `user_photos`, the key `person/{32 hex}`, the four routes, and two kinds of audit row.

## Consequences

- An additive migration and one more kind of object in the bucket. At most 64 KiB a person.
- The app grows by the choosing and cutting of a picture; the budget is measured when it is built.

## Not decided here

A picture for a mailbox, a picture of a sender of mail (which would tell someone outside that their mail was opened, or trust what mail claims), and cutting by hand.

## Sources

- `migrations/0001_auth.sql` (`user.image`), `packages/auth/fresh.ts` (`REFUSED_AUTH_PATHS`), `modules/mail/worker/lib/storage-keys.ts`, `modules/mail/shared/picture-signatures.ts`, `packages/platform/security-headers.ts`.
- [ADR-0028](0028-an-attached-picture-can-be-looked-at.md), [ADR-0029](0029-where-mail-rests-and-how-storage-is-named.md), [ADR-0032](0032-exports-and-deletion-an-owner-can-verify.md).
