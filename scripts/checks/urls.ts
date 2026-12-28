/**
 * S7, on the platform's side (ADR-0049, decision 4): no address and no word of mail is in a
 * request's URL. Whatever a request passes writes its URL down (the platform's logs, the zone's
 * analytics), so a URL names things by ids and says how a list is laid out, and nothing else.
 *
 * - A parameter of a path in the route table is one of `NAMED_BY`: an id Podbay made, or the
 *   token of a link. An address, a name or a search is sent in the body.
 * - A query parameter the Worker reads is one of `ASKED_FOR`. It is read by its name written out,
 *   so that this check can see it; the helpers that take the name are called with one.
 * - A path the app asks for is written with `at` (`packages/client/paths.ts`), which makes every
 *   value one segment of it: the path that is asked for is the one written in the code.
 */
import { type Check, read, repoFiles } from "./lib.ts";

/** What a path may name something by. Each is made by Podbay and says nothing about anyone. */
export const NAMED_BY: ReadonlySet<string> = new Set([
	"attachmentId",
	"deedId",
	"draftId",
	"emailId",
	"exportId",
	"folderId",
	"id",
	"invitationId",
	"keyId",
	"knownId",
	"labelId",
	// A mailbox, by its id: the guard and the routes of its addresses refuse any other shape.
	"mailbox",
	"mailboxId",
	"templateId",
	// The proof in an invitation or a recovery link.
	"token",
	"userId",
]);

/** The query parameters the Worker reads: which list, and how it is laid out. */
export const ASKED_FOR: ReadonlySet<string> = new Set([
	"folder",
	"limit",
	"order",
	"page",
	"threaded",
]);

const TABLE = "packages/auth/route-table.ts";

/** The one file with helpers that are handed a parameter's name, and those helpers. */
const HELPERS = { file: "modules/mail/worker/router.ts", named: "intQuery|boolQuery" } as const;

const HELPER_BODIES = new RegExp(
	`^(?:function (?:${HELPERS.named})\\(|const (?:${HELPERS.named}) = )[\\s\\S]*?^\\}`,
	"gm",
);

const WORKER =
	/^(apps\/podbay\/(workers|shared)|packages\/(auth|contract|platform)|modules\/[^/]+\/(worker|shared))\/.*\.ts$/;

/**
 * The paths with a parameter that the route table's text writes out. It is read as text because
 * this program's type check leaves the Worker's code out; the unit test holds that no path of the
 * table is missed.
 */
export function pathsIn(text: string): string[] {
	return [...text.matchAll(/["`]([^"`\n]*\/:[^"`\n]*)["`]/g)].map(([, path = ""]) => path);
}

/** The parameters of a route's path that are not known to name by an id. */
export function pathProblems(paths: readonly string[]): string[] {
	const problems = new Set<string>();
	for (const path of paths)
		for (const [, name = ""] of path.matchAll(/:([A-Za-z_]\w*)/g))
			if (!NAMED_BY.has(name))
				problems.add(
					`${TABLE}: ${path} takes \`:${name}\` in its path; send an address or a word in the body, or name the new id in scripts/checks/urls.ts (ADR-0049)`,
				);
	return [...problems];
}

/** The query parameters a file of the Worker reads that say more than how a list is laid out. */
export function queryProblems(file: string, text: string): string[] {
	if (!WORKER.test(file)) return [];
	const problems: string[] = [];
	const say = (what: string) => problems.push(`${file}: ${what} (ADR-0049, decision 4)`);
	const allowed = (name: string) => {
		if (!ASKED_FOR.has(name))
			say(`reads \`${name}\` from the URL; what a person asks for is sent in the body`);
	};
	// The helpers' own reading of the name they are handed: their calls are looked at below.
	const outside = file === HELPERS.file ? text.replace(HELPER_BODIES, "") : text;
	for (const [, asked = ""] of outside.matchAll(/\breq\s*\.\s*query\(\s*([^)]*?)\s*\)/g)) {
		const name = /^["'`](\w+)["'`]$/.exec(asked)?.[1];
		if (name !== undefined) allowed(name);
		else say("reads the URL's query without the parameter's name written out");
	}
	if (/\breq\s*\.\s*queries\(|\bsearchParams\b/.test(text))
		say("reads the URL's query past `req.query`");
	if (file === HELPERS.file)
		for (const [, asked = ""] of text.matchAll(
			new RegExp(`(?<!function )\\b(?:${HELPERS.named})\\(c, ([^)]*)\\)`, "g"),
		)) {
			const name = /^"(\w+)"$/.exec(asked)?.[1];
			if (name !== undefined) allowed(name);
			else say("hands a helper a parameter whose name is not written out");
		}
	return problems;
}

const APP = /^(apps\/podbay\/app|packages\/client|modules\/[^/]+\/app)\/.*\.tsx?$/;

/** The paths of the Worker a file of the app makes with a value in them and without `at`. */
export function appProblems(file: string, text: string): string[] {
	if (!APP.test(file)) return [];
	const made = [
		...text.matchAll(/(?<!\bat)`[^`\n]*?\/(?:api|agents|mcp)\/[^`]*?\$\{[^`]*`/g),
		...text.matchAll(/["']\/(?:api|agents|mcp)\/[^"'\n]*["']\s*\+/g),
	];
	return made.map(
		([written]) =>
			`${file}: ${written.slice(0, 60)} puts a value into a path by hand; write it with \`at\` of @podbay/client/paths`,
	);
}

export const check: Check = {
	name: "urls",
	run() {
		return [
			...pathProblems(pathsIn(read(TABLE))),
			...repoFiles().flatMap((file) =>
				WORKER.test(file)
					? queryProblems(file, read(file))
					: APP.test(file)
						? appProblems(file, read(file))
						: [],
			),
		];
	},
};
