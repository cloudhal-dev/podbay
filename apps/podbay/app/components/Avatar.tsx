// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

import { currentLanguage } from "~/i18n";
import { initials } from "~/lib/initials";

/** A person's initials on a disc. It is only a picture: whoever draws it says the name beside it. */
export default function Avatar({ name, large = false }: { name: string; large?: boolean }) {
	return (
		<span
			aria-hidden="true"
			className={`flex shrink-0 select-none items-center justify-center rounded-full bg-kumo-brand font-semibold text-white ${
				large ? "size-16 text-2xl" : "size-8 text-xs"
			}`}
		>
			{initials(name, currentLanguage())}
		</span>
	);
}
