// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

import { AuthNotConfigured, authFor } from "@podbay/auth/instance";
import type { ApiContext } from "@podbay/auth/middleware";
import { noticeLanguage, noticeWords } from "@podbay/auth/notice-words";
import { MIN_PASSWORD_LENGTH } from "@podbay/auth/options";
import { LIMITED } from "@podbay/auth/public-limits";
import {
	AddressSchema,
	instanceDomains,
	isInside,
	makeReset,
	markUnreachable,
	newProofCode,
	newResetToken,
	PROOF_MINUTES,
	pendingReset,
	proofHash,
	proveRecoveryAddress,
	RECIPIENT_CODES,
	recoveryOf,
	redeemReset,
	removeRecoveryAddress,
	resetMailed,
	resetNotMailed,
	resetTarget,
	setRecoveryAddress,
	tokenHash,
	typedCode,
} from "@podbay/auth/reset";
import { secret } from "@podbay/auth/secrets";
/**
 * A recovery address outside Podbay and a link mailed there to choose a new password (ADR-0042).
 *
 * The person's own address: `PUT` and `DELETE /api/v1/me/recovery-address` (fresh proof) and
 * `POST /api/v1/me/recovery-address/proof`. No id is in a path: the session says whose it is, and
 * no other route reads or sets it.
 *
 * The reset: `POST /api/reset/request`, `/api/reset/check` and `/api/reset/use`, public, in the
 * limit group `reset`. Asking answers 202 with one body whatever is asked, before anything is
 * looked up; the lookup and the mail run after the answer (`ctx.waitUntil`). The token travels in
 * the link's fragment, which no browser sends to a server, and in a body: never in a path.
 */
import { leaveNotice, noticeSender } from "@podbay/mail/worker";
import { errorFields, log } from "@podbay/platform/log";
import { Hono } from "hono";
import { z } from "zod";
import { languageChoiceOf } from "../lib/choices";
import type { Env } from "../types";

/** The one answer of asking for a reset, whatever is asked (decision 9). */
export const RESET_ASKED = { ok: true } as const;

/** The same answer for a token unknown, used, replaced or run out (decision 10). */
export const RESET_GONE = {
	error: "This link is not valid any more",
	code: "RESET_GONE",
} as const;

const RECOVERY_OFF = {
	error: "Recovery addresses are not offered on this instance",
	code: "NOT_FOUND",
} as const;

const AskBody = z.object({ email: AddressSchema });
const TokenBody = z.object({ token: z.string().min(1).max(128) });
const UseBody = z.object({
	token: z.string().min(1).max(128),
	password: z.string().min(MIN_PASSWORD_LENGTH).max(256),
});
const AddressBody = z.object({ address: AddressSchema });
const ProofBody = z.object({ code: z.string().max(32) });

export const reset = new Hono<ApiContext<Env>>();

/** The language of a person's mail: their choice, English when they left it to their device. */
async function languageOf(db: D1Database, userId: string) {
	return noticeLanguage(await languageChoiceOf(db, userId));
}

/** The instance secret, which keys the HMAC of a code; null without one. */
function instanceSecret(env: Env): string | null {
	const value = secret(env, "AUTH_SECRET") ?? "";
	return value.length >= 32 ? value : null;
}

// ── the person's own address ──────────────────────────────────────────────────────────────────

reset.put("/api/v1/me/recovery-address", async (c) => {
	const key = instanceSecret(c.env);
	if ((await noticeSender(c.env)) === null || key === null) return c.json(RECOVERY_OFF, 404);
	const parsed = AddressBody.safeParse(await c.req.json().catch(() => null));
	if (!parsed.success) return c.json({ error: "Invalid request", code: "INVALID" }, 400);
	const address = parsed.data.address;
	// Refused by its domain alone, so the answer says nothing about which mailboxes exist.
	if (isInside(address, instanceDomains(c.env.DOMAINS))) {
		return c.json(
			{ error: "A recovery address is outside Podbay", code: "RECOVERY_ADDRESS_INSIDE" },
			400,
		);
	}
	const userId = c.var.user.id;
	const now = Date.now();
	const code = newProofCode();
	const made = await setRecoveryAddress(c.env.DB, {
		userId,
		address,
		codeHash: await proofHash(key, userId, code),
		now,
	});
	if (!made) return c.json(LIMITED, 429);
	const words = noticeWords("proof", await languageOf(c.env.DB, userId), {
		code,
		until: new Date(now + PROOF_MINUTES * 60_000),
	});
	// The code leaves the Worker once, in the mail, and is not kept.
	const left = await leaveNotice(c.env, { kind: "proof", to: address, ...words });
	return c.json({
		recovery: await recoveryOf(c.env.DB, userId),
		mailed: left.left,
		// Why the code could not be mailed, as the service said it, for the app's words.
		...(left.left ? {} : { reason: left.code }),
	});
});

reset.delete("/api/v1/me/recovery-address", async (c) => {
	await removeRecoveryAddress(c.env.DB, c.var.user.id, Date.now());
	return c.body(null, 204);
});

reset.post("/api/v1/me/recovery-address/proof", async (c) => {
	const key = instanceSecret(c.env);
	if ((await noticeSender(c.env)) === null || key === null) return c.json(RECOVERY_OFF, 404);
	const parsed = ProofBody.safeParse(await c.req.json().catch(() => null));
	if (!parsed.success) return c.json({ error: "Invalid request", code: "INVALID" }, 400);
	const userId = c.var.user.id;
	// A code of the wrong shape is a wrong code, and is counted as a try.
	const code = typedCode(parsed.data.code) ?? parsed.data.code;
	const proved = await proveRecoveryAddress(c.env.DB, {
		userId,
		codeHash: await proofHash(key, userId, code),
		now: Date.now(),
	});
	if (proved !== "proven") {
		return c.json({ error: "That code is not right", code: "RECOVERY_CODE_WRONG" }, 400);
	}
	return c.json({ recovery: await recoveryOf(c.env.DB, userId) });
});

// ── the reset ─────────────────────────────────────────────────────────────────────────────────

/**
 * What follows a request, after its answer: if an admitted account has that sign-in address and
 * a proved recovery address, and the caps allow, a reset is made and mailed. Nothing of it is
 * told to whoever asked; a log line holds no address.
 */
async function sendReset(env: Env, origin: string, email: string): Promise<void> {
	if ((await noticeSender(env)) === null) return;
	const target = await resetTarget(env.DB, email);
	if (target === null) return;
	const now = Date.now();
	const token = newResetToken();
	const made = await makeReset(env.DB, {
		userId: target.userId,
		address: target.address,
		tokenHash: await tokenHash(token),
		now,
	});
	if (made === null) {
		log.info("reset.capped", { user: target.userId });
		return;
	}
	const words = noticeWords("reset", await languageOf(env.DB, target.userId), {
		link: `${origin}/reset#${token}`,
		until: made.expiresAt,
	});
	const left = await leaveNotice(env, { kind: "reset", to: target.address, ...words });
	if (left.left) {
		await resetMailed(env.DB, target.userId, Date.now());
		return;
	}
	await resetNotMailed(env.DB, made.id, Date.now());
	if (RECIPIENT_CODES.has(left.code)) {
		await markUnreachable(env.DB, target.userId, target.address, Date.now());
	}
}

reset.post("/api/reset/request", async (c) => {
	const parsed = AskBody.safeParse(await c.req.json().catch(() => null));
	// The only other answer, and it says nothing of any account.
	if (!parsed.success) return c.json({ error: "Invalid request", code: "INVALID" }, 400);
	const origin = new URL(c.req.url).origin;
	c.executionCtx.waitUntil(
		sendReset(c.env, origin, parsed.data.email).catch((error) => {
			log.error("reset.failed", errorFields(error));
		}),
	);
	return c.json(RESET_ASKED, 202);
});

reset.post("/api/reset/check", async (c) => {
	const parsed = TokenBody.safeParse(await c.req.json().catch(() => null));
	if (!parsed.success) return c.json(RESET_GONE, 410);
	const pending = await pendingReset(c.env.DB, parsed.data.token, Date.now());
	return pending === null ? c.json(RESET_GONE, 410) : c.json({ ok: true });
});

reset.post("/api/reset/use", async (c) => {
	const body = await c.req.json().catch(() => null);
	const parsed = UseBody.safeParse(body);
	if (!parsed.success) {
		// A password that is too short does not use the link up; a token that cannot be one is gone.
		return TokenBody.safeParse(body).success
			? c.json({ error: "Invalid request", code: "INVALID", fields: ["password"] }, 400)
			: c.json(RESET_GONE, 410);
	}
	const pending = await pendingReset(c.env.DB, parsed.data.token, Date.now());
	if (pending === null) return c.json(RESET_GONE, 410);
	let passwordHash: string;
	try {
		const context = await authFor(c.env, c.req.raw).$context;
		passwordHash = await context.password.hash(parsed.data.password);
	} catch (error) {
		if (error instanceof AuthNotConfigured) {
			return c.json(
				{ error: "Sign-in is not configured on this instance", code: "SIGN_IN_OFF" },
				503,
			);
		}
		log.error("reset.hash_failed", errorFields(error));
		return c.json({ error: "The password could not be set", code: "PASSWORD_NOT_SET" }, 500);
	}
	const used = await redeemReset(c.env.DB, {
		id: pending.id,
		userId: pending.userId,
		passwordHash,
		now: Date.now(),
	});
	return used ? c.json({ ok: true }) : c.json(RESET_GONE, 410);
});
