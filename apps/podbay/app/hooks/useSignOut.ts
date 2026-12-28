// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

import { useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { signOut } from "~/lib/session";

/** Signs out, forgets everything the app had read, and goes to the sign-in page. */
export function useSignOut(): () => Promise<void> {
	const queryClient = useQueryClient();
	const navigate = useNavigate();
	return async () => {
		await signOut();
		queryClient.clear();
		await navigate({ to: "/sign-in" });
	};
}
