// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

import { z } from "zod";

/** The text of a body read within a limit (`bodyWithin`) as JSON, to be held to a schema next. */
export const JsonTextSchema = z.string().transform((text, context) => {
	try {
		return JSON.parse(text) as unknown;
	} catch {
		context.addIssue({ code: "custom", message: "not JSON" });
		return z.NEVER;
	}
});
