// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * How the app's every part asks the Worker and says what went wrong: a refusal of the Worker
 * (`ApiError`), the app's own words for a failure it stopped itself (`Said`), the words a person
 * is shown for either (`refusalWords`), and one request with a time limit (`request`). No product
 * logic and no words of its own (`./refusals.ts`); the app runs it, never the Worker.
 */
import { somethingFailed, wordsForCode } from "./refusals";

const REQUEST_TIMEOUT_MS = 30_000;

/**
 * A refusal from the Worker. Its message is the app's own words for the answer's code, in the
 * person's language, never the English `error` of the answer (#39): `body` keeps both.
 */
export class ApiError extends Error {
	status: number;
	body: Record<string, unknown>;

	constructor(status: number, body: Record<string, unknown>) {
		super(wordsForCode(body.code) ?? somethingFailed());
		this.name = "ApiError";
		this.status = status;
		this.body = body;
	}
}

/**
 * Words the app made itself, already in the person's language (`t()`), carried by an error
 * thrown on the app's own way: `refusalWords` shows them as they are. The Worker's English never
 * travels in one: a refusal from the Worker is an `ApiError`.
 */
export class Said extends Error {}

/**
 * What to tell a person about a failure: the app's words for the Worker's code when it gave one
 * the app knows, and otherwise `fallback`, the words of the place it happened. Never the
 * Worker's English, and never what a script error said.
 */
export function refusalWords(error: unknown, fallback: string = somethingFailed()): string {
	if (error instanceof Said) return error.message;
	return (error instanceof ApiError ? wordsForCode(error.body.code) : null) ?? fallback;
}

/**
 * One request to the Worker, ended after a time limit or when the caller stops it. A refusal is
 * thrown as an `ApiError`; an answer of JSON is read as it, `204` as nothing, anything else as a
 * blob.
 */
export async function request<T>(url: string, options: RequestInit = {}): Promise<T> {
	const controller = new AbortController();
	const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

	// Combine caller signal (e.g. TanStack Query abort) with our timeout signal
	const signal = options.signal
		? AbortSignal.any([options.signal, controller.signal])
		: controller.signal;

	try {
		const res = await fetch(url, {
			...options,
			signal,
			headers: {
				"Content-Type": "application/json",
				...(options.headers as Record<string, string>),
			},
		});

		if (!res.ok) {
			const body = await res.json().catch(() => ({}));
			throw new ApiError(res.status, body as Record<string, unknown>);
		}

		if (res.status === 204) return undefined as T;

		const contentType = res.headers.get("content-type") ?? "";
		if (contentType.includes("application/json")) {
			return res.json() as Promise<T>;
		}
		return res.blob() as unknown as T;
	} finally {
		clearTimeout(timeout);
	}
}
