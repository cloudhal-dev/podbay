import starlight from "@astrojs/starlight";
import { defineConfig } from "astro/config";
import { GROUPS, RECORDS_INDEX, REPOSITORY, SITE } from "./site/pages.ts";

export default defineConfig({
	site: SITE,
	// Every page is a directory, and every link to one ends in a slash, as Cloudflare serves it.
	trailingSlash: "always",
	// Styles stay files of the site: the content policy allows no <style> element.
	build: { inlineStylesheets: "never" },
	markdown: { smartypants: false },
	integrations: [
		starlight({
			title: "Podbay",
			description: "Self-hosted mail that runs entirely in your own Cloudflare account.",
			favicon: "/favicon.svg",
			customCss: ["./src/styles/site.css"],
			social: [{ icon: "github", label: "Podbay on GitHub", href: REPOSITORY }],
			credits: false,
			sidebar: [
				...GROUPS.map((group) => ({
					label: group.label,
					items: group.pages.map((page) => ({ label: page.label, slug: page.slug })),
				})),
				{
					label: "Decisions",
					items: [
						{ label: RECORDS_INDEX.label, slug: RECORDS_INDEX.slug },
						{ label: "Records", collapsed: true, items: [{ autogenerate: { directory: "adr" } }] },
					],
				},
			],
		}),
	],
});
