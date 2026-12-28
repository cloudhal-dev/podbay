// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

import { Fragment } from "react";
import { addressBreaks } from "~/lib/address-breaks";

/**
 * A name or an address that goes on to a second row where its row is too narrow, at the `@`
 * and the dots of a domain first (#52), and anywhere after that: nothing is cut off.
 */
export default function Breakable({ text }: { text: string }) {
	let at = 0;
	return addressBreaks(text).map((part) => {
		const key = at;
		at += part.length;
		return (
			<Fragment key={key}>
				{key > 0 && <wbr />}
				{part}
			</Fragment>
		);
	});
}
