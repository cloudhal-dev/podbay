/**
 * Which of the repository's documents are pages of the site, and where each stands (ADR-0050).
 *
 * `docs/` stays the one source: a page is made from its document when the site is built and is
 * never committed. A document that is not here has no page, and a link to it goes to GitHub.
 */

export const REPOSITORY = "https://github.com/cloudhal-dev/podbay";
export const SITE = "https://podbay.cloudhal.dev";

export interface Page {
	/** The document, from the repository's root. */
	readonly source: string;
	/** The page's path on the site, without slashes at its ends. */
	readonly slug: string;
	/** Its name in the sidebar. */
	readonly label: string;
	/** One sentence for search engines and link previews. */
	readonly description: string;
}

export interface Group {
	readonly label: string;
	readonly pages: readonly Page[];
}

/** The documents beside the decision records, in the sidebar's order. */
export const GROUPS: readonly Group[] = [
	{
		label: "How Podbay works",
		pages: [
			{
				source: "docs/architecture.md",
				slug: "architecture",
				label: "Architecture",
				description: "What Podbay is, how it is built on Cloudflare, and what it will not do.",
			},
			{
				source: "docs/feature-scope.md",
				slug: "feature-scope",
				label: "Feature scope",
				description: "What Podbay's mail does and will do, phase by phase.",
			},
			{
				source: "docs/auth-and-access.md",
				slug: "auth-and-access",
				label: "Sign-in and access",
				description: "How people and programs sign in, and who may open which mailbox.",
			},
		],
	},
	{
		label: "The project",
		pages: [
			{
				source: "docs/roadmap.md",
				slug: "roadmap",
				label: "Roadmap",
				description: "Where the project is going, what is done and what comes next.",
			},
			{
				source: "docs/status.md",
				slug: "status",
				label: "Status",
				description: "Which rule is held by which check today, and what is knowingly left open.",
			},
			{
				source: "docs/engineering-rules.md",
				slug: "engineering-rules",
				label: "Engineering rules",
				description: "The rules every change is held to, each with what enforces it.",
			},
			{
				source: "docs/security/README.md",
				slug: "security",
				label: "Security records",
				description: "How Podbay is audited, and the record of each audit.",
			},
			{
				source: "docs/cloudflare/README.md",
				slug: "cloudflare",
				label: "Cloudflare facts",
				description: "How each fact about Cloudflare that Podbay relies on is recorded.",
			},
		],
	},
];

export const RECORDS_DIR = "docs/adr";
export const RECORDS_INDEX: Page = {
	source: `${RECORDS_DIR}/README.md`,
	slug: "adr",
	label: "All decisions",
	description: "Every architecture decision record of Podbay, with its status.",
};

/**
 * The documents of `docs/` that have no page, each with the reason. A new document is in one of
 * the lists or the build stops, so leaving one out is always a decision.
 */
export const NOT_PAGES: Readonly<Record<string, string>> = {
	"docs/live-check.md": "the working record of one trial instance",
	"docs/repository.md": "the record of the repository's own settings on GitHub",
};
