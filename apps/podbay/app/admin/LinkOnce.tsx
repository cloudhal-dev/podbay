// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

import CopyButton from "@podbay/ui/copy-button";
import { t } from "~/i18n";

/** A link shown once, with what to do with it. It is kept nowhere: it goes with its dialog. */
export default function LinkOnce({
	words,
	link,
	copy,
}: {
	words: string;
	link: string;
	/** What the button that copies it is called. */
	copy: string;
}) {
	return (
		<div className="grid gap-3">
			<p className="m-0 text-sm text-kumo-strong">{words}</p>
			<div className="flex items-start gap-1 rounded-md bg-kumo-tint px-3 py-2">
				<code className="min-w-0 flex-1 break-all text-xs text-kumo-default">{link}</code>
				<CopyButton text={link} label={copy} copied={t("Copied!")} />
			</div>
		</div>
	);
}
