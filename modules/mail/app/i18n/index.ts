// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * Mail's words: the message runtime of `@podbay/i18n`, with mail's own catalogs handed to it
 * (ADR-0018, decision 8: each module keeps its messages beside its code). Every screen of mail
 * imports this module, so mail's catalogs are in place before one of its words is asked for. The
 * shell hands the runtime its own catalogs (`apps/podbay/app/i18n/index.ts`); the runtime reads them all.
 */
import { addCatalog } from "@podbay/i18n";
import { trAtoM } from "./tr/a-to-m";
import { trNtoS } from "./tr/n-to-s";
import { trTtoZ } from "./tr/t-to-z";

// The Turkish of `./tr.ts` but its part for pictures in the text, which comes with those parts
// (`../lib/picture-words.ts`): so that part is not in the first load (rule D13).
addCatalog("mail", "tr", { ...trAtoM, ...trNtoS, ...trTtoZ });

export * from "@podbay/i18n";
