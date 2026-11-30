// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * The app's Vite configuration is `apps/podbay/vite.config.ts` (ADR-0018). It is taken from here
 * so that `vite dev`, `vite build` and `vite preview` run from the repository's root, where the
 * Worker's configuration, its local secrets and its local data are.
 */
export { default } from "./apps/podbay/vite.config.ts";
