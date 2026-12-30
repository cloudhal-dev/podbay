/**
 * The response headers of the site (rule S11), written into the build as `_headers`, which
 * Cloudflare applies to static assets. They are the app's own list (`@podbay/platform`) under a
 * content policy of the site's own: everything from the site itself, nothing from anywhere else.
 */
import { createHash } from "node:crypto";
import { pageHeaders, policyText } from "@podbay/platform/security-headers";

/** Cloudflare's limit on one line of `_headers` (docs/cloudflare/ledger.json). */
export const MAX_LINE = 2000;

export const scriptHash = (script: string): string =>
	`'sha256-${createHash("sha256").update(script).digest("base64")}'`;

/**
 * The inline scripts the pages may hold, all Starlight's own, by hash. The build stops at one that
 * is not here (check.ts), so a script that got into a document is refused and never allowed by its
 * own hash. An update of Starlight that changes one asks for a look at it and a new line here.
 */
export const SCRIPTS: Readonly<Record<string, string>> = {
	"'sha256-CucRf0bf0xYD/oKdMuRRn1yhi9AJeUlkP4LSbkp47Ls='": "sets the theme before the first paint",
	"'sha256-yiTapURQAzVYqJIJXL03Gepg/022hHZUVvS4f8isCN8='": "shows the theme that is chosen",
	"'sha256-ouQU14NtEb8CeI9AWOob7LOC+0guh4HHNPUznftIIRg='": "the choice of a theme",
	"'sha256-hP48sUywTAXyg22qvpdOC/cYIA8MfPdKEbPC/mvGk4M='": "the element around a choice",
	"'sha256-f/zAUE74ucc3JYp4r4QQvkJofoQdkOIhHYK+jeZ6eko='": "the key that opens the search",
	"'sha256-VgrgcKBvIM3XpiLJ6fEv1Vy6YHBwlKLkYtFdfBMouTo='":
		"keeps which groups of the sidebar are open",
	"'sha256-wX2yOADeV+NMngflD5uYi3vl50SHC4sfM1EmylVjlX4='": "opens those groups again",
	"'sha256-7eCV4jtsr4t4knb3c4FCRPeu7GGZeOUGE3XvWix0XOQ='":
		"puts the sidebar back where it was scrolled",
	"'sha256-ucPfdYc9FPIvbmnn9ECv3eLKYLt8/heMPFQ+hNTn6jY='": "the menu on a phone",
};

/** The policy, with the hash of each inline script on the list: another one does not run. */
export function contentPolicy(hashes: readonly string[] = Object.keys(SCRIPTS)): string {
	return policyText({
		"default-src": ["'none'"],
		// The search runs its index in WebAssembly, in the page.
		"script-src": ["'self'", "'wasm-unsafe-eval'", ...hashes],
		"style-src": ["'self'"],
		// The colours of a code sample are custom properties in style attributes.
		"style-src-attr": ["'unsafe-inline'"],
		"img-src": ["'self'", "data:"],
		"font-src": ["'self'"],
		"connect-src": ["'self'"],
		"form-action": ["'none'"],
		"base-uri": ["'none'"],
		"object-src": ["'none'"],
		"frame-ancestors": ["'none'"],
	});
}

export function headersFile(hashes?: readonly string[]): string {
	const headers = Object.entries(pageHeaders(contentPolicy(hashes)));
	const lines = ["/*", ...headers.map(([name, value]) => `  ${name}: ${value}`)];
	const long = lines.find((line) => line.length > MAX_LINE);
	if (long !== undefined) throw new Error(`_headers: a line of ${long.length} characters`);
	return `${lines.join("\n")}\n`;
}
