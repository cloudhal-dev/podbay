// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * A save of a mailbox's settings names the `rev` of the copy it was made on (#32). One made on
 * an older copy is refused with 409 and this code, and changes nothing: the app reads the
 * settings again and makes its one change on top. A save without `rev` is refused with 400.
 */
export const SETTINGS_STALE = "STALE";
