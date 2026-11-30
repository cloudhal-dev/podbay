/**
 * Tier 0: the key of a used authenticator code's claim (packages/auth/used-codes.ts, issue #59).
 *
 * The key is an HMAC under the instance secret, which signs other things too. What it signs
 * starts with a fixed label of this use, so a value made here can never be one made elsewhere
 * from the same person and the same characters.
 */
import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { claimKey, USED_CODE_LABEL, USED_CODE_PREFIX } from "../../packages/auth/used-codes.ts";

const SECRET = "s".repeat(32);
const hmac = (message: string) => createHmac("sha256", SECRET).update(message).digest("hex");

describe("the key of a claim", () => {
	it("is the HMAC of the label of this use, the person and the code, under the instance secret", async () => {
		expect(await claimKey(SECRET, "user-1", "123456")).toBe(
			`${USED_CODE_PREFIX}${hmac(`${USED_CODE_LABEL}\nuser-1\n123456`)}`,
		);
	});

	it("is not what the same secret makes of the person and the code alone", async () => {
		const key = await claimKey(SECRET, "user-1", "123456");
		expect(key).not.toBe(`${USED_CODE_PREFIX}${hmac("user-1\n123456")}`);
		expect(key).not.toContain(hmac("user-1\n123456"));
		expect(key).not.toContain(hmac("user-1123456"));
	});

	it("has a fixed label that names this use and holds no line break", () => {
		expect(USED_CODE_LABEL).toBe("podbay/used-authenticator-code/v1");
		expect(USED_CODE_LABEL).not.toContain("\n");
	});

	it("differs for another person, another code and another secret, and holds neither", async () => {
		const key = await claimKey(SECRET, "user-1", "123456");
		expect(await claimKey(SECRET, "user-2", "123456")).not.toBe(key);
		expect(await claimKey(SECRET, "user-1", "123457")).not.toBe(key);
		expect(await claimKey("t".repeat(32), "user-1", "123456")).not.toBe(key);
		expect(key).not.toContain("123456");
		expect(key).not.toContain("user-1");
		expect(key).toMatch(/^podbay-used-code-[0-9a-f]{64}$/);
	});
});
