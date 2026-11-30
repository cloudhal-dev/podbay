/**
 * S8 and D7: one send path. Mail leaves from one file, `leaving.ts` of the mailbox object, by one
 * call of the service (ADR-0016, decision 4, as ADR-0042, decision 13, amends it): `handTo` is the
 * only code that reads the send binding and the only caller of the adapter around it, for a
 * mailbox's message (`leaveOne`) and for a notice of the instance (`leaveNotice`) alike; and the
 * handover of a mailbox's message has no other caller.
 *
 * - the send binding (`.EMAIL`) is read in one file only;
 * - the adapter (`modules/mail/worker/email-sender.ts`) is called from that file only, and once;
 * - a notice of the instance (`leaveNotice`, ADR-0042) is asked for by the shell's reset routes
 *   (`apps/podbay/workers/routes/reset.ts`) and by no other file;
 * - the handover (`handOver` of `modules/mail/worker/durableObject/submissions.ts`) is called from that
 *   file only, and once.
 */
import { existsSync } from "node:fs";
import { type Check, read, repoFiles } from "./lib.ts";

/** The one file that lets mail leave. */
export const LEAVING = "modules/mail/worker/durableObject/leaving.ts";
const ADAPTER = "modules/mail/worker/email-sender.ts";
const HANDOVER = "modules/mail/worker/durableObject/submissions.ts";
/** The one file that asks for a notice of the instance to leave (ADR-0042). */
export const NOTICE_CALLER = "apps/podbay/workers/routes/reset.ts";
const SHIPPED =
	/^(apps\/[^/]+\/(workers|shared)|packages|modules\/[^/]+\/(worker|shared))\/.*\.ts$/;

/** Comments are prose about the rule, not code that breaks it. */
function withoutComments(source: string): string {
	return source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`])\/\/.*$/gm, "$1");
}

const count = (code: string, pattern: RegExp): number => (code.match(pattern) ?? []).length;

export function senderProblems(file: string, source: string): string[] {
	if (!SHIPPED.test(file)) return [];
	const code = withoutComments(source);
	const problems: string[] = [];
	const binding = count(code, /\.EMAIL\b/g);
	const adapter = count(code, /\bsendEmail\s*\(/g);
	const handover = count(code, /\bhandOver\s*\(/g);
	const notice = count(code, /\bleaveNotice\s*\(/g);

	if (file === LEAVING) {
		if (binding !== 1) problems.push(`${file}: reads the send binding ${binding} times, not once`);
		if (adapter !== 1) problems.push(`${file}: calls the send adapter ${adapter} times, not once`);
		if (handover !== 1) problems.push(`${file}: makes the handover ${handover} times, not once`);
		// Its definition, and no call of its own.
		if (notice !== 1) problems.push(`${file}: names leaveNotice( ${notice} times, not once`);
		return problems;
	}
	if (file !== NOTICE_CALLER && notice > 0) {
		problems.push(`${file}: asks for a notice to leave; only ${NOTICE_CALLER} may (ADR-0042)`);
	}
	if (binding > 0) {
		problems.push(`${file}: reads the send binding; only ${LEAVING} may (rule S8)`);
	}
	if (file !== ADAPTER && adapter > 0) {
		problems.push(`${file}: calls the send adapter; only ${LEAVING} may (rule S8)`);
	}
	if (file !== HANDOVER && (handover > 0 || /\bhandOver\b/.test(code))) {
		problems.push(`${file}: makes the handover; only ${LEAVING} may (ADR-0016)`);
	}
	return problems;
}

export const check: Check = {
	name: "sender",
	run() {
		const problems: string[] = [];
		const files = repoFiles().filter((file) => existsSync(file));
		for (const file of files) problems.push(...senderProblems(file, read(file)));
		if (!files.includes(LEAVING)) problems.push(`${LEAVING} is missing: nothing lets mail leave`);
		return problems;
	},
};
