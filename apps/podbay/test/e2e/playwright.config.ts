// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

import { defineConfig, type PlaywrightTestConfig } from "@playwright/test";
import { engineOf, SECOND_ENGINE_SPECS } from "./engines.ts";

const PORT = 4174;
const PROXY_PORT = 4175;

/**
 * The browser of this run (issue #42, `engines.ts`). Chrome is the installed one (set
 * PODBAY_E2E_CHANNEL to use another channel) and runs every spec; nothing is downloaded for it.
 * With PODBAY_E2E_ENGINE set to `firefox` or `webkit`, the run is in that engine's build of the
 * pinned Playwright, which CI installs, and runs only the specs of `SECOND_ENGINE_SPECS`.
 */
const engine = engineOf(process.env.PODBAY_E2E_ENGINE);
const project: NonNullable<PlaywrightTestConfig["projects"]>[number] =
	engine === "chrome"
		? {
				name: "chrome",
				testMatch: "*.spec.ts",
				use: {
					browserName: "chromium",
					channel: process.env.PODBAY_E2E_CHANNEL ?? "chrome",
					// The browser's own calls home are kept to a minimum; what remains is filtered by
					// host in the fixture (BROWSER_OWN in engines.ts). These switches are Chrome's alone.
					launchOptions: {
						args: ["--disable-features=AutofillServerCommunication,OptimizationHints"],
					},
				},
			}
		: {
				name: engine,
				testMatch: Object.keys(SECOND_ENGINE_SPECS),
				use: { browserName: engine },
			};

/**
 * Tier 6: the built app in a real browser, under its real response headers.
 *
 * One server, one worker, tests in order: they share one instance (one owner, one mailbox), and
 * the server is slow to start. One engine a run (`project` above).
 */
export default defineConfig({
	testDir: ".",
	projects: [project],
	outputDir: "../../../../test-results",
	fullyParallel: false,
	workers: 1,
	retries: 0,
	forbidOnly: !!process.env.CI,
	reporter: [["list"]],
	timeout: 60_000,
	expect: { timeout: 10_000 },
	globalSetup: "./global-setup.ts",
	use: {
		baseURL: `http://localhost:${PORT}`,
		trace: "retain-on-failure",
		// A message in a test may try to open, download or locate anything; the browser gets no
		// permission of any kind.
		permissions: [],
		// The app itself is reached directly; everything else goes to the proxy and is refused.
		proxy: { server: `http://127.0.0.1:${PROXY_PORT}`, bypass: "localhost" },
	},
	webServer: [
		{
			command: "node scripts/e2e-server.ts",
			cwd: "../../../..",
			url: `http://localhost:${PORT}/api/health`,
			reuseExistingServer: false,
			// Asked to stop, not killed: the server puts the build's local variables back.
			gracefulShutdown: { signal: "SIGTERM", timeout: 10_000 },
			timeout: 240_000,
			stdout: "ignore",
			stderr: "pipe",
		},
		{
			// Everything the browser sends anywhere but localhost ends here (apps/podbay/test/e2e/proxy.ts).
			command: "node apps/podbay/test/e2e/proxy.ts",
			cwd: "../../../..",
			url: `http://127.0.0.1:${PROXY_PORT}/__contacts`,
			reuseExistingServer: false,
			timeout: 30_000,
		},
	],
});
