// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

import { useKumoToastManager } from "@cloudflare/kumo";
import { useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { t } from "~/i18n";
import { signOut } from "~/lib/session";

/**
 * Signs out, forgets everything the app had read, and goes to the sign-in page. When the Worker
 * could not be asked the session is still there, and the person is told so.
 */
export function useSignOut(): () => Promise<void> {
	const queryClient = useQueryClient();
	const navigate = useNavigate();
	const toasts = useKumoToastManager();
	return async () => {
		try {
			await signOut();
		} catch {
			toasts.add({ title: t("You are still signed in. Try again."), variant: "error" });
			return;
		}
		queryClient.clear();
		await navigate({ to: "/sign-in" });
	};
}
