// Copyright (c) 2026 Cloudflare, Inc.
// Licensed under the Apache 2.0 license found in the LICENSE file or at:
//     https://opensource.org/licenses/Apache-2.0
// Modified by the Podbay contributors.

import { Button, Tooltip } from "@cloudflare/kumo";
import { CheckIcon, CopyIcon } from "@phosphor-icons/react";
import { useState } from "react";

/**
 * A button that copies a text and says so for a moment. A package has no words of its own: the
 * caller hands in what the button is called and what it says once the text is copied.
 */
export default function CopyButton({
	text,
	label,
	copied: copiedWords,
}: {
	text: string;
	/** What the button does, as its name and its tooltip. */
	label: string;
	/** What the tooltip says for a moment after the text was copied. */
	copied: string;
}) {
	const [copied, setCopied] = useState(false);

	const handleCopy = async () => {
		try {
			await navigator.clipboard.writeText(text);
			setCopied(true);
			setTimeout(() => setCopied(false), 2000);
		} catch {
			// Clipboard API unavailable or permission denied — ignore silently
		}
	};

	return (
		<Tooltip content={copied ? copiedWords : label} asChild>
			<Button
				variant="ghost"
				shape="square"
				size="sm"
				icon={
					copied ? (
						<CheckIcon size={12} weight="bold" className="text-kumo-success" />
					) : (
						<CopyIcon size={12} />
					)
				}
				onClick={handleCopy}
				aria-label={label}
			/>
		</Tooltip>
	);
}
