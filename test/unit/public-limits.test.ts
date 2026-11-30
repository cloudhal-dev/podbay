/**
 * Tier 0: the limits of Podbay's own public routes (packages/auth/public-limits.ts, issue #10)
 * and the comparison of the setup token they stand in front of.
 *
 * - the limits and the answer of a refused request are written out, so a change is on purpose;
 * - the bucket of an address: IPv4 as it is, IPv6 by its /64, an IPv4 address written as IPv6
 *   as the IPv4 address, no address in one bucket of its own;
 * - the key is an HMAC under the instance secret over a label of this use, the group and the
 *   bucket, and holds nothing of the address;
 * - the setup token is compared by `sameSecret` alone, which compares digests of one length.
 */
import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
	clientBucket,
	LIMIT_LABEL,
	LIMITED,
	limitKey,
	NO_ADDRESS,
	PUBLIC_LIMITS,
} from "../../packages/auth/public-limits.ts";
import { sameSecret } from "../../packages/auth/secrets.ts";

const SECRET = "s".repeat(32);
const hmac = (message: string) => createHmac("sha256", SECRET).update(message).digest("hex");

describe("the limits", () => {
	it("are written out, a fixed window per group", () => {
		expect(PUBLIC_LIMITS).toEqual({
			setup: { max: 5, windowSeconds: 900 },
			invitation: { max: 20, windowSeconds: 900 },
			recovery: { max: 10, windowSeconds: 900 },
			// ADR-0042: the three calls of a link mailed to a recovery address.
			reset: { max: 10, windowSeconds: 900 },
			status: { max: 60, windowSeconds: 60 },
		});
	});

	it("answer a refused request with one body that names no route, token or address", () => {
		expect(LIMITED).toEqual({ error: "Too many requests. Try again later.", code: "LIMITED" });
	});
});

describe("the bucket of an address", () => {
	it.each([
		["192.0.2.1", "192.0.2.1"],
		[" 192.0.2.1 ", "192.0.2.1"],
		["2001:db8:1:2:3:4:5:6", "2001:0db8:0001:0002::/64"],
		["2001:DB8:1:2::9", "2001:0db8:0001:0002::/64"],
		["2001:db8::1", "2001:0db8:0000:0000::/64"],
		["::1", "0000:0000:0000:0000::/64"],
		["::ffff:192.0.2.7", "192.0.2.7"],
		["::ffff:c000:207", "192.0.2.7"],
		["0:0:0:0:0:ffff:192.0.2.7", "192.0.2.7"],
	])("of %s is %s", (address, bucket) => {
		expect(clientBucket(address)).toBe(bucket);
	});

	it("is the same for every address of one /64 and differs for the next /64", () => {
		expect(clientBucket("2001:db8:5:6::1")).toBe(clientBucket("2001:db8:5:6:ffff:ffff:ffff:ffff"));
		expect(clientBucket("2001:db8:5:6::1")).not.toBe(clientBucket("2001:db8:5:7::1"));
	});

	it("of a request without an address is one bucket of its own", () => {
		expect(clientBucket(null)).toBe(NO_ADDRESS);
		expect(clientBucket("")).toBe(NO_ADDRESS);
		expect(clientBucket("   ")).toBe(NO_ADDRESS);
	});

	it("of something that is not an address is that text, never a bucket of a real address", () => {
		expect(clientBucket("2001:db8::1::2")).toBe("2001:db8::1::2");
		expect(clientBucket("not-an-address")).toBe("not-an-address");
		expect(clientBucket("1:2:3:4:5:6:7:8:9")).toBe("1:2:3:4:5:6:7:8:9");
	});
});

describe("the key of a count", () => {
	it("is the HMAC of the label of this use, the group and the bucket, under the instance secret", async () => {
		expect(await limitKey(SECRET, "setup", "192.0.2.1")).toBe(
			hmac(`${LIMIT_LABEL}\nsetup\n192.0.2.1`),
		);
	});

	it("differs between groups and is not what the secret makes of the address alone", async () => {
		const setup = await limitKey(SECRET, "setup", "192.0.2.1");
		expect(setup).not.toBe(await limitKey(SECRET, "recovery", "192.0.2.1"));
		expect(setup).not.toBe(hmac("192.0.2.1"));
		expect(setup).not.toContain("192.0.2.1");
		expect(setup).toMatch(/^[0-9a-f]{64}$/);
	});

	it("has a fixed label that names this use and holds no line break", () => {
		expect(LIMIT_LABEL).toBe("podbay/public-route-limit/v1");
	});
});

describe("the setup token", () => {
	it("is compared by sameSecret alone in both calls that take it", () => {
		for (const file of [
			"apps/podbay/workers/routes/account.ts",
			"apps/podbay/workers/routes/recovery.ts",
		]) {
			const source = readFileSync(new URL(`../../${file}`, import.meta.url), "utf8");
			expect(source, file).toContain("await sameSecret(parsed.data.token, expected)");
			// No other comparison of the token or of the expected value.
			expect(source, file).not.toMatch(/[!=]==?\s*expected|expected\s*[!=]==?/);
			expect(source, file).not.toMatch(/\.token\s*[!=]==?|[!=]==?\s*parsed\.data\.token/);
			expect(source, file).not.toMatch(/expected\.(startsWith|includes|localeCompare)/);
		}
	});

	it("matches only itself, whatever the lengths", async () => {
		const token = "t".repeat(48);
		expect(await sameSecret(token, token)).toBe(true);
		expect(await sameSecret(`${token}x`, token)).toBe(false);
		expect(await sameSecret(token.slice(0, -1), token)).toBe(false);
		expect(await sameSecret("", token)).toBe(false);
		expect(await sameSecret(`${token.slice(0, -1)}u`, token)).toBe(false);
	});
});
