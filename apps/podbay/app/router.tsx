// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

/**
 * The route tree. Podbay is a single-page app: the Worker serves the API and static assets, and
 * every screen is routed here in the browser.
 */
import { Button, Empty, LinkProvider, Toasty, TooltipProvider } from "@cloudflare/kumo";
import { WarningIcon } from "@phosphor-icons/react";
import { ApiError } from "@podbay/client/requests";
import { COMMON_REFUSALS } from "@podbay/contract/refusals";
import {
	ComposeSession,
	EmailListRoute,
	hostMail,
	keepSearchesOf,
	MailboxRoute,
	SearchResultsRoute,
	SettingsRoute,
	useUIStore,
} from "@podbay/mail/app";
import { errorFields, log } from "@podbay/platform/log";
import { ConfirmProvider } from "@podbay/ui/confirm";
import { MutationCache, QueryCache, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
	createRootRoute,
	createRoute,
	createRouter,
	Outlet,
	redirect,
	useLocation,
	useNavigate,
	useRouter,
} from "@tanstack/react-router";
import { forwardRef, useEffect, useState } from "react";
import { accountRoutes } from "~/account/routes";
import { adminRoutes } from "~/admin/routes";
import AccountMenu from "~/components/AccountMenu";
import { FreshProofProvider, useFreshProof } from "~/components/FreshProof";
import MailboxById from "~/components/MailboxById";
import { useChoicesSync, useDisplay } from "~/hooks/useDisplay";
import { currentLanguage, t } from "~/i18n";
import { changeText } from "~/lib/member-change-words";
import "~/lib/refusal-words";
import { isHeld, readStorageLimit, sessionKeys, useMe } from "~/lib/session";
import AcceptRoute from "~/routes/accept";
import HomeRoute from "~/routes/home";
import MembersRoute from "~/routes/members";
import NotFoundRoute from "~/routes/not-found";
import OwnerRecoveryRoute from "~/routes/owner-recovery";
import RecoverRoute from "~/routes/recover";
import ResetRoute from "~/routes/reset";
import SetupRoute from "~/routes/setup";
import SignInRoute from "~/routes/sign-in";

// Mail's app side takes the shell's parts it uses from here, before anything is drawn
// (ADR-0018: a module never imports the shell).
hostMail({
	display: useDisplay,
	useMe,
	meKey: sessionKeys.me,
	readStorageLimit,
	useFreshProof,
	AccountMenu,
	changeText,
});

const queryClient = new QueryClient({
	defaultOptions: {
		queries: {
			staleTime: 30_000,
			refetchOnWindowFocus: false,
			retry: (failureCount, error) => {
				// A 4xx answer (not found, not allowed) will not change on a retry.
				if (error instanceof ApiError && error.status >= 400 && error.status < 500) {
					return false;
				}
				return failureCount < 2;
			},
		},
	},
	queryCache: new QueryCache({ onError: askWhoAgainWhenHeld }),
	mutationCache: new MutationCache({
		onError: (error) => {
			askWhoAgainWhenHeld(error);
			// Fallback for mutations that do not handle their own errors.
			log.error("ui.mutation_failed", errorFields(error));
		},
	}),
});

/**
 * The Worker answered that the person must set up the authenticator app first (ADR-0041): their
 * grace ended, say, while the app was open. The person is asked for again, and the answer leads
 * them to the page where they set it up.
 */
function askWhoAgainWhenHeld(error: unknown): void {
	if (error instanceof ApiError && error.body.code === COMMON_REFUSALS.secondStep) {
		void queryClient.invalidateQueries({ queryKey: sessionKeys.me });
	}
}

/** Kumo renders its links through this, so in-app links navigate without a page load. */
const KumoLink = forwardRef<
	HTMLAnchorElement,
	React.AnchorHTMLAttributes<HTMLAnchorElement> & { href?: string }
>(function KumoLink({ href, onClick, ...props }, ref) {
	const router = useRouter();
	const internal = href?.startsWith("/") ?? false;
	return (
		<a
			href={href}
			ref={ref}
			{...props}
			onClick={(event) => {
				onClick?.(event);
				if (!internal || event.defaultPrevented) return;
				if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
				event.preventDefault();
				void router.navigate({ href });
			}}
		/>
	);
});

const SIGNED_OUT_PATHS = ["/sign-in", "/setup", "/setup/recovery", "/reset"];
/** Where a person sets up their authenticator app. */
const SECURITY_PATH = "/account/security";
const SIGNED_OUT_PREFIXES = ["/accept/", "/recover/"];

/**
 * Sends a visitor without a session to the sign-in screen. This is navigation, not protection:
 * the Worker refuses every request that has no session, whatever the browser shows.
 */
function SessionGate() {
	const { data: me, isPending } = useMe();
	const { pathname } = useLocation();
	const navigate = useNavigate();
	const signedOutPage =
		SIGNED_OUT_PATHS.includes(pathname) || SIGNED_OUT_PREFIXES.some((p) => pathname.startsWith(p));
	// The person's choices come with their account (ADR-0012); the browser's copy drew the first paint.
	useChoicesSync(me?.user.id);
	// Past searches are this account's alone: those of anyone signed in here before are removed
	// (ADR-0026, decision 4).
	const userId = me?.user.id;
	useEffect(() => {
		if (userId !== undefined) keepSearchesOf(userId);
	}, [userId]);

	useEffect(() => {
		if (!isPending && me === null && !signedOutPage)
			void navigate({ to: "/sign-in", replace: true });
	}, [isPending, me, signedOutPage, navigate]);

	// An owner or administrator without the authenticator app is held by the Worker until they set
	// it up (ADR-0041, decision 14): the app leads them to the one page where they can.
	const held = isHeld(me);
	const onSecurity = pathname === SECURITY_PATH;
	useEffect(() => {
		if (held && !signedOutPage && !onSecurity) void navigate({ to: SECURITY_PATH, replace: true });
	}, [held, signedOutPage, onSecurity, navigate]);

	if (signedOutPage) return <Outlet />;
	if (isPending || me === null || me === undefined) return null;
	if (held && !onSecurity) return null;
	// The message being written lives beside the signed-in pages, not inside one mailbox's: going
	// to the list of mailboxes or the account keeps it (#113). It goes when the person signs out.
	return (
		<ComposeSession>
			<Outlet />
		</ComposeSession>
	);
}

function RootLayout() {
	// The words are read when a screen is drawn, so a change of language draws everything again.
	useDisplay((state) => state.language);
	// Where the notes are drawn (#122). Kumo's viewport has a layer of its own (`z-1`), so in the
	// page's own it would be under the writing window (`z-40`), where the notes open on a wide
	// screen. Drawn in this container, one layer above the window, a note is read whatever is open.
	// Kumo's viewport is fixed to the bottom right; a transform makes this container the box it is
	// fixed in, so while the window is open the container ends above the window's bottom row and
	// a note rests above Send and the rest, at every width. The container lets the pointer through;
	// a note takes it, so it can still be pressed and swiped away.
	const [notes, setNotes] = useState<HTMLElement | null>(null);
	const windowOpen = useUIStore(
		(state) => state.isComposing && state.composePlacement === "window",
	);
	return (
		<QueryClientProvider client={queryClient}>
			<LinkProvider component={KumoLink}>
				<TooltipProvider>
					<Toasty container={notes ?? undefined}>
						<FreshProofProvider key={currentLanguage()}>
							<ConfirmProvider cancel={t("Cancel")} goAhead={t("Continue")}>
								<SessionGate />
							</ConfirmProvider>
						</FreshProofProvider>
					</Toasty>
					<div
						ref={setNotes}
						className={`pointer-events-none fixed inset-x-0 top-0 z-50 [transform:translateZ(0)] [&_*]:pointer-events-auto ${windowOpen ? "bottom-16" : "bottom-0"}`}
					/>
				</TooltipProvider>
			</LinkProvider>
		</QueryClientProvider>
	);
}

function RootError({ error }: { error: unknown }) {
	const description =
		error instanceof Error && import.meta.env.DEV
			? error.message
			: t("An unexpected error occurred. Please try again.");
	return (
		<div className="flex items-center justify-center min-h-screen p-8">
			<Empty
				icon={<WarningIcon size={48} className="text-kumo-inactive" />}
				title={t("Something went wrong")}
				description={description}
				contents={
					<Button
						variant="primary"
						onClick={() => {
							window.location.href = "/";
						}}
					>
						{t("Go Home")}
					</Button>
				}
			/>
		</div>
	);
}

const rootRoute = createRootRoute({
	component: RootLayout,
	errorComponent: RootError,
	notFoundComponent: NotFoundRoute,
});

const homeRoute = createRoute({
	getParentRoute: () => rootRoute,
	path: "/",
	component: HomeRoute,
});

const signInRoute = createRoute({
	getParentRoute: () => rootRoute,
	path: "/sign-in",
	component: SignInRoute,
});

const setupRoute = createRoute({
	getParentRoute: () => rootRoute,
	path: "/setup",
	component: SetupRoute,
});

const acceptRoute = createRoute({
	getParentRoute: () => rootRoute,
	path: "/accept/$token",
	component: AcceptRoute,
});

const recoverRoute = createRoute({
	getParentRoute: () => rootRoute,
	path: "/recover/$token",
	component: RecoverRoute,
});

const ownerRecoveryRoute = createRoute({
	getParentRoute: () => rootRoute,
	path: "/setup/recovery",
	component: OwnerRecoveryRoute,
});

/** "Forgot your password?", and where a link mailed to a recovery address lands (ADR-0042). */
const resetRoute = createRoute({
	getParentRoute: () => rootRoute,
	path: "/reset",
	component: ResetRoute,
});

const membersRoute = createRoute({
	getParentRoute: () => rootRoute,
	path: "/members/$mailboxId",
	component: () => (
		<MailboxById missing={<NotFoundRoute />}>
			<MembersRoute />
		</MailboxById>
	),
});

const mailboxRoute = createRoute({
	getParentRoute: () => rootRoute,
	path: "/mailbox/$mailboxId",
	component: () => (
		<MailboxById missing={<NotFoundRoute />}>
			<MailboxRoute />
		</MailboxById>
	),
});

const mailboxIndexRoute = createRoute({
	getParentRoute: () => mailboxRoute,
	path: "/",
	beforeLoad: ({ params }) => {
		throw redirect({
			to: "/mailbox/$mailboxId/emails/$folder",
			params: { mailboxId: params.mailboxId, folder: "inbox" },
			replace: true,
		});
	},
});

/** `?open=<id>`: the conversation that is open, so Back returns to the list. */
function openConversation(search: Record<string, unknown>): { open?: string } {
	return typeof search.open === "string" && search.open !== "" ? { open: search.open } : {};
}

/**
 * `?page=<n>`: the page of the list, from the second on, so a reload of an open conversation
 * still knows the page it was opened from and can step from it.
 */
function listPage(search: Record<string, unknown>): { page?: number } {
	const page = Number(search.page);
	return Number.isSafeInteger(page) && page > 1 ? { page } : {};
}

/** What a list keeps in the address: its page and the conversation open from it. */
function listSearch(search: Record<string, unknown>): { page?: number; open?: string } {
	return { ...listPage(search), ...openConversation(search) };
}

const emailListRoute = createRoute({
	getParentRoute: () => mailboxRoute,
	path: "emails/$folder",
	validateSearch: listSearch,
	component: EmailListRoute,
});

const settingsRoute = createRoute({
	getParentRoute: () => mailboxRoute,
	path: "settings",
	component: SettingsRoute,
	// Which tab of the settings is open.
	validateSearch: (search: Record<string, unknown>): { tab?: string } =>
		typeof search.tab === "string" ? { tab: search.tab } : {},
});

const searchRoute = createRoute({
	getParentRoute: () => mailboxRoute,
	path: "search",
	validateSearch: (
		search: Record<string, unknown>,
	): { q: string; page?: number; open?: string } => ({
		q: typeof search.q === "string" ? search.q : "",
		...listSearch(search),
	}),
	component: SearchResultsRoute,
});

const routeTree = rootRoute.addChildren([
	homeRoute,
	signInRoute,
	setupRoute,
	acceptRoute,
	recoverRoute,
	ownerRecoveryRoute,
	resetRoute,
	membersRoute,
	mailboxRoute.addChildren([mailboxIndexRoute, emailListRoute, settingsRoute, searchRoute]),
	accountRoutes(rootRoute),
	adminRoutes(rootRoute),
]);

export const router = createRouter({ routeTree, defaultPreload: "intent" });

declare module "@tanstack/react-router" {
	interface Register {
		router: typeof router;
	}
}
