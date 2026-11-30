/**
 * B4 and ADR-0029: storage is named in one place each.
 *
 * - A mailbox's Durable Object and its assistant's are named by one function, in
 *   `modules/mail/worker/lib/mailbox-rpc.ts` (decision 3): no other shipped file calls
 *   `idFromName`, `getByName`, `idFromString`, `newUniqueId` or `jurisdiction` on a namespace,
 *   and none hands a request or a name to the agents SDK, which names an object from the path
 *   (`routeAgentRequest`, `getAgentByName`) or its lower layer (`routePartykitRequest`,
 *   `getServerByName`).
 * - The object reads which mailbox it is from its own table (decision 5): only
 *   `modules/mail/worker/durableObject/identity.ts` reads `ctx.id.name`.
 * - A key in the bucket is made in `modules/mail/worker/lib/storage-keys.ts` and read from a
 *   row (decision 10): no other file of the Worker builds one from parts (`raw/${…}`,
 *   `file/${…}`, `attachments/${…}`, `export/${…}`).
 */
import { existsSync } from "node:fs";
import { type Check, read, repoFiles } from "./lib.ts";

/** The one file that names a mailbox's objects. */
export const NAMING = "modules/mail/worker/lib/mailbox-rpc.ts";
/** The one file that reads the name an object was reached by. */
export const IDENTITY = "modules/mail/worker/durableObject/identity.ts";
/** The one file that makes a key. */
export const KEYS = "modules/mail/worker/lib/storage-keys.ts";

const SHIPPED = /^(apps\/[^/]+\/(workers|shared)|packages|modules)\/.*\.ts$/;
/** The Worker's side, where a key could be used: the app builds addresses, never keys. */
const WORKER_SIDE = /^(apps\/[^/]+\/workers|packages|modules\/[^/]+\/(worker|shared))\//;

/** Comments are prose about the rule, not code that breaks it. */
function withoutComments(source: string): string {
	return source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`])\/\/.*$/gm, "$1");
}

const NAMES_AN_OBJECT =
	/\.(idFromName|getByName|idFromString|newUniqueId|jurisdiction)\s*\(|\b(routeAgentRequest|getAgentByName|routePartykitRequest|getServerByName)\s*\(/;
const READS_ITS_NAME = /\bid\.name\b/;
const BUILDS_A_KEY = /(raw|file|attachments|export)\/\$\{/;

export function storageProblems(file: string, source: string): string[] {
	if (!SHIPPED.test(file)) return [];
	const code = withoutComments(source);
	const problems: string[] = [];
	if (file !== NAMING && NAMES_AN_OBJECT.test(code)) {
		problems.push(`${file}: names a Durable Object; only ${NAMING} may (ADR-0029, decision 3)`);
	}
	if (file !== IDENTITY && READS_ITS_NAME.test(code)) {
		problems.push(`${file}: reads an object's name; only ${IDENTITY} may (ADR-0029, decision 5)`);
	}
	if (file !== KEYS && WORKER_SIDE.test(file) && BUILDS_A_KEY.test(code)) {
		problems.push(`${file}: builds a storage key; only ${KEYS} may (ADR-0029, decision 10)`);
	}
	return problems;
}

export const check: Check = {
	name: "storage",
	run() {
		const problems: string[] = [];
		const files = repoFiles().filter((file) => existsSync(file));
		for (const file of files) problems.push(...storageProblems(file, read(file)));
		for (const needed of [NAMING, IDENTITY, KEYS]) {
			if (!files.includes(needed)) problems.push(`${needed} is missing`);
		}
		return problems;
	},
};
