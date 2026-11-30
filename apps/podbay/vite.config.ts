// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { cloudflare } from "@cloudflare/vite-plugin";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const at = (path: string) => fileURLToPath(new URL(path, import.meta.url));
const stateDir = process.env.PODBAY_STATE_DIR;

/**
 * The app, `apps/podbay` (ADR-0018, decision 2): its page, its shell and the Worker's entry are
 * here. The Worker's configuration stays at the repository's root by the project lead's decision
 * of 2026-11-30 (`wrangler.jsonc`, with the local secrets beside it, which the Vite plugin reads
 * there and `.claude/settings.json` keeps unread), and so do what the build and the local
 * instance write: `dist/` and `.wrangler/state`. Every command runs from the root, which takes
 * this file through `vite.config.ts` there.
 */
export default defineConfig({
	root: at("."),
	plugins: [
		react(),
		tailwindcss(),
		cloudflare({
			viteEnvironment: { name: "worker" },
			configPath: at("../../wrangler.jsonc"),
			// The developer's local data stays in the root's `.wrangler/state`. A second local
			// instance with its own data: set PODBAY_STATE_DIR to a directory, from the root.
			persistState: {
				path: stateDir ? resolve(process.cwd(), stateDir) : at("../../.wrangler/state"),
			},
			// PODBAY_OFFLINE keeps every binding local: no connection to a Cloudflare account, so
			// nothing can call a model. The browser tests run this way.
			...(process.env.PODBAY_OFFLINE ? { remoteBindings: false } : {}),
		}),
	],
	resolve: {
		alias: {
			"~": at("./app"),
			shared: at("./shared"),
		},
	},
	build: {
		// At the root, where the release, the budgets and the deny rules of the secrets look.
		outDir: at("../../dist"),
		emptyOutDir: true,
	},
	environments: {
		worker: { build: { sourcemap: true } },
	},
});
