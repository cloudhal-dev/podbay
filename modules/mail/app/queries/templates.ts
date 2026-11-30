// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback } from "react";
import type { Template, TemplateEntry } from "../../shared/templates";
import api from "../services/api";
import { queryKeys } from "./keys";

/**
 * The signed-in person's own templates (ADR-0025), by name, without their bodies. Another tab or
 * device sees a change when it next loads the list (decision 12).
 */
export function useTemplates(enabled = true) {
	return useQuery<readonly TemplateEntry[]>({
		queryKey: queryKeys.templates.list,
		queryFn: async () => (await api.listTemplates()).templates,
		enabled,
	});
}

/**
 * One template with its body, asked of the Worker every time it is put into a message, so what
 * goes in is what is stored now and not what another tab cached before a change.
 */
export function useTemplateBody(): (id: string) => Promise<Template> {
	const qc = useQueryClient();
	return useCallback(
		(id: string) =>
			qc.fetchQuery({
				queryKey: queryKeys.templates.detail(id),
				queryFn: () => api.getTemplate(id),
				staleTime: 0,
			}),
		[qc],
	);
}

/** What a change of the templates asks again: the list, and the bodies kept. */
function changed(qc: ReturnType<typeof useQueryClient>) {
	return qc.invalidateQueries({ queryKey: queryKeys.templates.list });
}

export function useCreateTemplate() {
	const qc = useQueryClient();
	return useMutation({
		mutationFn: (template: { name: string; html: string }) => api.createTemplate(template),
		onSuccess: () => changed(qc),
	});
}

export function useUpdateTemplate() {
	const qc = useQueryClient();
	return useMutation({
		mutationFn: ({ id, ...change }: { id: string; name?: string; html?: string }) =>
			api.updateTemplate(id, change),
		onSuccess: () => changed(qc),
	});
}

export function useDeleteTemplate() {
	const qc = useQueryClient();
	return useMutation({
		mutationFn: (id: string) => api.deleteTemplate(id),
		onSuccess: (_, id) => {
			qc.removeQueries({ queryKey: queryKeys.templates.detail(id) });
			return changed(qc);
		},
	});
}
