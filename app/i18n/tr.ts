// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * Turkish. Each message is named by its English text; `pnpm static messages` holds this list to
 * the messages the app names (rule D8). A word before a bar, as in `place|Archive`, says what
 * the message is about and is not part of the English.
 *
 * The messages are kept in three files, by the first character of the English, so that none
 * grows past the size a file may have (rule D4): `./tr/a-to-m.ts` holds those that begin, in
 * upper case, before "N", `./tr/n-to-s.ts` those from "N" to "S", and `./tr/t-to-z.ts` the
 * rest. A new message goes into the one its English belongs to, in order. The words only the
 * picture parts of the writing window show are a fourth part, `./tr/pictures.ts` (ADR-0044): the
 * app hands the first three to the runtime at once (`./index.ts`) and that one when those parts
 * load (`app/lib/picture-words.ts`), so it is not part of the first load (rule D13).
 */
import { trAtoM } from "./tr/a-to-m.ts";
import { trNtoS } from "./tr/n-to-s.ts";
import { trPictures } from "./tr/pictures.ts";
import { trTtoZ } from "./tr/t-to-z.ts";

export const tr: Readonly<Record<string, string>> = {
	...trAtoM,
	...trNtoS,
	...trTtoZ,
	...trPictures,
};
