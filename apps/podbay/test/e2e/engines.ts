// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * Which browser engine a run of the browser tests uses (issue #42).
 *
 * The whole suite runs in the installed Chrome, as before. The content policies, the sandboxed
 * mail frame and passkeys are exactly what engines differ on, so the tests about the policy and
 * the mail frame run again in a second engine: Firefox and WebKit, the builds the pinned
 * Playwright ships (`playwright install --with-deps <engine>` in CI, never on a developer's
 * machine by these tests). A run is in one engine only, named by `PODBAY_E2E_ENGINE`; a run
 * without it is Chrome's.
 */

/** The engines the second run uses. CI runs each as a job of its own. */
export const SECOND_ENGINES = ["firefox", "webkit"] as const;
export type SecondEngine = (typeof SECOND_ENGINES)[number];
export type Engine = "chrome" | SecondEngine;

/**
 * The spec files a second engine runs, each with why it is here. A test in one of them that an
 * engine cannot run skips itself there, with the reason, by `test.skip`.
 */
export const SECOND_ENGINE_SPECS: Readonly<Record<string, string>> = {
	"policy.spec.ts":
		"the response headers, the page's content policy on every screen, and the page's policy stopping a script in a frame it inherits",
	"hostile-mail.spec.ts":
		"hostile messages run nothing, contact nothing and cannot reach the app around the sandboxed frame",
	"mail-frame.spec.ts":
		"remote images only when asked, embedded images without a request, links that open outside the app",
};

/**
 * Why the other spec files are not run in a second engine. Two of them cannot be: they drive the
 * browser through the Chrome DevTools Protocol, which only Chromium has, and say so in their own
 * `test.skip`. The rest are journeys through the app's screens, whose rules (who may do what,
 * what is stored) are proven in the Workers runtime and do not change with the engine; they stay
 * in Chrome alone so that the second run stays short.
 */
export const NOT_IN_SECOND_ENGINE: Readonly<Record<string, string>> = {
	"sign-in.spec.ts":
		"its passkey step uses Chrome's virtual authenticator (WebAuthn over the DevTools Protocol), which Firefox and WebKit do not offer through Playwright",
	"swipe.spec.ts":
		"its touches are sent through the DevTools Protocol (Input.dispatchTouchEvent), which only Chromium has",
	"frame-size.spec.ts":
		"it measures Chrome's own layout and timing of the frame (how often it reports, CSS such as if() that only Chromium parses, computed style as Chrome writes it); a second engine's numbers would be another test",
};

/**
 * Hosts a browser talks to for itself, whatever page is open (form autofill, updates, safe
 * browsing, settings). They are not something a message did, so "hosts contacted" leaves them
 * out, for that engine only and only among what reached the proxy: a page's own request (one the
 * fixture's route saw) is always counted. Chrome's are Google's, Firefox's Mozilla's; no host of
 * WebKit's own build is known, so none is left out for it. No test file names a host of these
 * (`test/unit/e2e-engines.test.ts` reads every spec for one).
 */
export const BROWSER_OWN: Readonly<Record<"chromium" | "firefox" | "webkit", RegExp | null>> = {
	chromium: /(?:^|\.)(?:googleapis\.com|google\.com|gstatic\.com|gvt1\.com|gvt2\.com)$/,
	firefox: /(?:^|\.)(?:mozilla\.com|mozilla\.net|mozilla\.org|firefox\.com|mozaws\.net)$/,
	webkit: null,
};

/** The engine of this run, from `PODBAY_E2E_ENGINE`; anything else is refused. */
export function engineOf(value: string | undefined): Engine {
	if (value === undefined || value === "" || value === "chrome") return "chrome";
	if ((SECOND_ENGINES as readonly string[]).includes(value)) return value as SecondEngine;
	throw new Error(
		`PODBAY_E2E_ENGINE is "${value}"; it is chrome, ${SECOND_ENGINES.join(" or ")}, or not set`,
	);
}
