// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * The Turkish of what only the picture parts of the writing window say (ADR-0044), handed to the
 * runtime when the first of those parts loads. Imported for that alone by each of them, so the
 * words are not part of the app's first load (rule D13); `apps/podbay/app/i18n/tr.ts` holds them with the
 * rest for the check of messages.
 */
import { addCatalog } from "../i18n/index";
import { trPictures } from "../i18n/tr/pictures";

addCatalog("pictures", "tr", trPictures);
