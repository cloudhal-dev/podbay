---
paths:
  - "apps/podbay/app/**"
  - "packages/ui/**"
  - "modules/*/app/**"
  - "apps/podbay/index.html"
  - "apps/podbay/public/**"
---

# This is the app

Load the `podbay-ui` skill before you edit.

- No markup is injected anywhere but the mail frame; the page runs under a strict content policy.
- The Worker decides; the app only shows. A sensitive change goes through `useFreshProof()`.
- `apps/podbay/public/_headers` is generated: change `packages/platform/security-headers.ts` (the headers and policies) or `apps/podbay/shared/page-headers.ts` (the page's, with the mail frame's script), then run `node scripts/checks/headers.ts --write`.
