// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * The app's words: the message runtime of `@podbay/i18n`, with the app's catalogs handed to it.
 * Every screen imports `~/i18n`, so the catalogs are in place before a word is asked for.
 */
import { addCatalog } from "@podbay/i18n";
import { trAtoM } from "./tr/a-to-m";
import { trNtoS } from "./tr/n-to-s";
import { trTtoZ } from "./tr/t-to-z";

// The Turkish of `./tr.ts` but its part for pictures in the text, which comes with those parts
// (`app/lib/picture-words.ts`): so that part is not in the first load (rule D13).
addCatalog("app", "tr", { ...trAtoM, ...trNtoS, ...trTtoZ });

export * from "@podbay/i18n";
