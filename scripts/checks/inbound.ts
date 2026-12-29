/**
 * B1 and B8 (ADR-0030, decision 5): inbound mail has one producer and one parser.
 *
 * - the inbound queue's binding (`.INBOUND`) is read in one file of the shipped code, the
 *   mailbox object's `durableObject/ringing.ts`, and once there: the mailbox object is the only
 *   producer of the queue, and every consumer declares who may produce for it;
 * - the mail parser (`postal-mime`) is imported, other than for its types, by one file of the
 *   shipped code, the queue's consumer `modules/mail/worker/filing.ts`, and once there: the
 *   `email` handler stores the original and never parses it;
 * - the arrival (`modules/mail/worker/arrival.ts`) brings in no log and no console: the platform
 *   adds the event's fields to a line, and that event names the sender and the recipient, so its
 *   lines are handed to an event of their own (rule S7, #282).
 *
 * What it does not see: the binding read under another name (`env["INBOUND"]`, a destructuring),
 * or the parser reached through a module that re-exports it under another path.
 */
import { existsSync } from "node:fs";
import { type Check, read, repoFiles } from "./lib.ts";

/** The one file that sends to the inbound queue. */
export const PRODUCER = "modules/mail/worker/durableObject/ringing.ts";
/** The one file that parses mail: the inbound queue's consumer. */
export const CONSUMER = "modules/mail/worker/filing.ts";
/**
 * Mail's code that runs in the event of a message that arrives, and so writes no line itself. What
 * it calls runs there too; `test/workerd/arrival-lines.test.ts` holds that nothing is written by it
 * when each of its steps fails.
 */
export const ARRIVAL = "modules/mail/worker/arrival.ts";

const SHIPPED = /^(apps\/[^/]+\/(app|workers|shared)|packages|modules)\/.*\.(ts|tsx)$/;

/** Comments are prose about the rule, not code that breaks it. */
function withoutComments(source: string): string {
	return source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`])\/\/.*$/gm, "$1");
}

const count = (code: string, pattern: RegExp): number => (code.match(pattern) ?? []).length;

/** A way of bringing the parser's code in: an import or re-export of values, or a dynamic one. */
const PARSER = [
	/\bimport\s+(?!type\b)[^;]*?\bfrom\s*["']postal-mime(?:\/[^"']*)?["']/g,
	/\bexport\s+(?!type\b)[^;]*?\bfrom\s*["']postal-mime(?:\/[^"']*)?["']/g,
	/\bimport\s*\(\s*["']postal-mime(?:\/[^"']*)?["']\s*\)/g,
	/\brequire\s*\(\s*["']postal-mime(?:\/[^"']*)?["']\s*\)/g,
];

export function inboundProblems(file: string, source: string): string[] {
	if (!SHIPPED.test(file)) return [];
	const code = withoutComments(source);
	const problems: string[] = [];
	const binding = count(code, /\.INBOUND\b/g);
	const parser = PARSER.reduce((sum, pattern) => sum + count(code, pattern), 0);
	if (file === PRODUCER) {
		if (binding !== 1) problems.push(`${file}: reads the inbound queue ${binding} times, not once`);
	} else if (binding > 0) {
		problems.push(`${file}: reads the inbound queue; only ${PRODUCER} may (ADR-0030, B8)`);
	}
	if (file === CONSUMER) {
		if (parser !== 1) problems.push(`${file}: imports the mail parser ${parser} times, not once`);
	} else if (parser > 0) {
		problems.push(`${file}: imports the mail parser; only ${CONSUMER} may (ADR-0030, B1)`);
	}
	if (file === ARRIVAL && /\blog\b(?!["'/])|\bconsole\b/.test(code)) {
		problems.push(`${file}: writes a log line in an event that names the sender (S7, #282)`);
	}
	return problems;
}

export const check: Check = {
	name: "inbound",
	run() {
		const problems: string[] = [];
		const files = repoFiles().filter((file) => existsSync(file));
		for (const file of files) problems.push(...inboundProblems(file, read(file)));
		for (const needed of [PRODUCER, CONSUMER, ARRIVAL]) {
			if (!files.includes(needed)) problems.push(`${needed} is missing`);
		}
		return problems;
	},
};

if (import.meta.url === `file://${process.argv[1]}`) {
	const problems = await check.run();
	for (const p of problems) process.stderr.write(`inbound: ${p}\n`);
	process.exitCode = problems.length === 0 ? 0 : 1;
}
