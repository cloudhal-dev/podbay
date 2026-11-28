// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

import { useNavigate, useSearch } from "@tanstack/react-router";
import { useCallback, useEffect, useRef } from "react";
import { useDisplay } from "~/hooks/useDisplay";

/**
 * The page of the list on screen, kept in the address (`?page=<n>`, from the second on) as the
 * open conversation is. A reload of an open conversation then still knows the page it was opened
 * from, so Newer and Older step from it. Another folder or another search is another address and
 * starts on its first page; another order starts there too.
 */
export function useListPage(): [number, (page: number) => void] {
	const { page = 1 } = useSearch({ strict: false }) as { page?: number };
	const navigate = useNavigate();
	const order = useDisplay((state) => state.order);

	const setPage = useCallback(
		(next: number) => {
			void navigate({
				to: ".",
				search: ((previous: Record<string, unknown>) => ({
					...previous,
					page: next > 1 ? next : undefined,
				})) as never,
			});
		},
		[navigate],
	);

	// Not when the list first shows: the page in the address is the one to show then.
	const orderWas = useRef(order);
	useEffect(() => {
		if (orderWas.current === order) return;
		orderWas.current = order;
		setPage(1);
	}, [order, setPage]);

	return [page, setPage];
}
