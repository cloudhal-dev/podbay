// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

import { Node } from "@tiptap/react";
import { SIGNATURE_MARK } from "../../lib/signatures";

/**
 * A signature's block in the editor (ADR-0022, decision 8): it keeps its mark while a message
 * is written, saved as a draft and sent, so the Signature menu finds it again. It holds blocks
 * as the rest of the message does, and its mark has no value.
 */
export const SignatureNode = Node.create({
	name: "signature",
	group: "block",
	content: "block+",
	defining: true,
	parseHTML: () => [{ tag: `div[${SIGNATURE_MARK}]` }],
	renderHTML: () => ["div", { [SIGNATURE_MARK]: "" }, 0],
});
