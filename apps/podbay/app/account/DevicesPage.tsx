// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

import Sessions from "~/components/security/Sessions";
import { t } from "~/i18n";
import { Head } from "./parts";

/** The browsers a person is signed in with, and ending them. */
export default function DevicesPage() {
	return (
		<>
			<Head title={t("Devices")} about={t("The browsers that can open your mail.")} />
			<Sessions />
		</>
	);
}
