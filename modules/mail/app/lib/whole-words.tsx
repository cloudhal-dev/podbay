// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

import type { ReactNode } from "react";

/**
 * Words for a note that hold an address. A long address has no place to break, and Kumo's note
 * cuts off what does not fit: what went would be its domain, the part that says whose it is.
 */
export const wholeWords = (words: string): ReactNode => (
	<span className="wrap-anywhere">{words}</span>
);
