// Copyright 2026 Cloudhal and the Podbay contributors
// Licensed under the Apache 2.0 license found in the LICENSE file.

import {
	Banner,
	Button,
	DropdownMenu,
	Empty,
	Input,
	LayerCard,
	Loader,
	Select,
	Table,
} from "@cloudflare/kumo";
import {
	CaretDownIcon,
	CaretUpIcon,
	DotsThreeIcon,
	MagnifyingGlassIcon,
} from "@phosphor-icons/react";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { type ReactNode, useState } from "react";
import { dateLanguage, t } from "~/i18n";
import { finds, ordered } from "./find";

/** How many rows a list draws at first, and how many more each time it is asked. */
const ROWS = 50;
/** The value of a filter that filters nothing; an address holds none for it. */
const ALL = "";

/** A list's filters, as the address holds them, so a filtered list can be linked to and reloaded. */
export type Filters = Readonly<Record<string, string | undefined>>;

/** The filters in the address, and changing them: `undefined` takes one out. */
export function useFilters(): [Filters, (change: Filters) => void] {
	const search = useSearch({ strict: false }) as Filters;
	const navigate = useNavigate();
	return [
		search,
		(change) =>
			void navigate({
				to: ".",
				search: (before: Filters) => ({ ...before, ...change }),
				replace: true,
			} as Parameters<typeof navigate>[0]),
	];
}

/** One filter above a list: its name, what it says when it filters nothing, and its values. */
export interface FilterChoice {
	/** Its key in the address. */
	key: string;
	label: string;
	all: string;
	options: readonly { value: string; label: string }[];
}

/**
 * What stands above every list of the area: a search field, the filters, a way to clear them,
 * and how many rows are shown.
 */
export function ListTools({
	typed,
	onType,
	searchLabel,
	choices,
	count,
}: {
	typed?: string;
	onType?: (typed: string) => void;
	searchLabel?: string;
	choices: readonly FilterChoice[];
	count?: string;
}) {
	const [filters, change] = useFilters();
	const filtering = Boolean(typed) || choices.some(({ key }) => filters[key]);
	return (
		<div className="mb-3 grid grid-cols-2 items-center gap-2 sm:flex sm:flex-wrap">
			{onType && (
				<div className="col-span-2 sm:w-64">
					<Input
						type="search"
						size="sm"
						className="w-full"
						aria-label={searchLabel}
						placeholder={searchLabel}
						value={typed}
						onChange={(event) => onType(event.target.value)}
					/>
				</div>
			)}
			{choices.map(({ key, label, all, options }) => (
				<div key={key} className="min-w-0">
					<Select
						aria-label={label}
						size="sm"
						className="w-full"
						value={filters[key] ?? ALL}
						onValueChange={(value) => change({ [key]: value ? String(value) : undefined })}
						items={[{ label: all, value: ALL }, ...options]}
					/>
				</div>
			))}
			{filtering && (
				<Button variant="ghost" size="sm" onClick={() => clear(choices, change, onType)}>
					{t("Clear filters")}
				</Button>
			)}
			{count && (
				<p
					role="status"
					className="m-0 text-sm text-kumo-subtle max-sm:order-last max-sm:col-span-2 sm:ml-auto"
				>
					{count}
				</p>
			)}
		</div>
	);
}

function clear(
	choices: readonly FilterChoice[],
	change: (change: Filters) => void,
	onType?: (typed: string) => void,
) {
	onType?.("");
	change(Object.fromEntries(choices.map(({ key }) => [key, undefined])));
}

/** What a list says when the filters leave nothing, with the way back to all of it. */
export function NothingMatches({ onClear }: { onClear: () => void }) {
	return (
		<Empty
			size="sm"
			icon={<MagnifyingGlassIcon size={32} />}
			title={t("Nothing matches.")}
			description={t("Try other words, or clear the filters.")}
			contents={
				<Button size="sm" onClick={onClear}>
					{t("Clear filters")}
				</Button>
			}
		/>
	);
}

/** What can be done with one row, behind one button at its end. */
export function RowMenu({ of, children }: { of: string; children: ReactNode }) {
	return (
		<DropdownMenu>
			<DropdownMenu.Trigger
				render={
					<Button
						variant="ghost"
						size="sm"
						shape="square"
						icon={<DotsThreeIcon size={18} weight="bold" />}
						aria-label={t("Actions for {name}", { name: of })}
						// On a phone the button takes a press on 44 px, drawn as it is.
						className="max-md:relative max-md:after:absolute max-md:after:-inset-2.25"
					/>
				}
			/>
			<DropdownMenu.Content align="end">{children}</DropdownMenu.Content>
		</DropdownMenu>
	);
}

/** One column of a list. `sort` is what its heading orders by. */
export interface Column<T> {
	label: string;
	cell: (row: T) => ReactNode;
	sort?: (row: T) => string | number;
	/** Where the column is drawn: on a narrow screen the first cell says it instead. */
	className?: string;
}

/**
 * A list of the area (#127): searched, filtered and ordered in the browser, since the Worker
 * gives each of these lists whole. The search is as typed and goes with the page; the filters
 * are in the address.
 */
export default function Listing<T>({
	name,
	rows,
	failed,
	columns,
	choices = [],
	holds,
	text,
	searchLabel,
	keyOf,
	menu,
	count,
	empty,
}: {
	/** What the table is called. */
	name: string;
	/** Every row, or undefined while they are read. */
	rows: readonly T[] | undefined;
	/** What to say when they could not be read. */
	failed?: string | false;
	columns: readonly Column<T>[];
	choices?: readonly FilterChoice[];
	/** Whether a row has a filter's value. */
	holds?: (row: T, key: string, value: string) => boolean;
	/** The text of a row a search looks in. */
	text: (row: T) => string;
	searchLabel: string;
	keyOf: (row: T) => string;
	menu: (row: T) => ReactNode;
	/** How many rows there are, in words. */
	count: (all: number) => string;
	/** What a list without any row says. */
	empty?: ReactNode;
}) {
	const [filters, change] = useFilters();
	const [typed, setTyped] = useState("");
	const [order, setOrder] = useState<{ column: number; down: boolean } | null>(null);
	const [drawn, setDrawn] = useState(ROWS);
	if (failed) return <Banner variant="error" text={failed} />;
	if (rows === undefined) {
		return (
			<div className="flex justify-center py-10">
				<Loader />
			</div>
		);
	}
	if (rows.length === 0) {
		return (
			<LayerCard>
				<LayerCard.Primary>{empty}</LayerCard.Primary>
			</LayerCard>
		);
	}
	const found = rows.filter(
		(row) =>
			finds(typed, text(row)) &&
			choices.every(({ key }) => {
				const value = filters[key];
				return !value || (holds?.(row, key, value) ?? true);
			}),
	);
	const by = order && columns[order.column]?.sort;
	const shown = by ? ordered(found, by, order.down, dateLanguage()) : found;
	return (
		<>
			<ListTools
				typed={typed}
				onType={setTyped}
				searchLabel={searchLabel}
				choices={choices}
				count={
					found.length === rows.length
						? count(rows.length)
						: t("{shown} of {all}", { shown: found.length, all: rows.length })
				}
			/>
			<LayerCard className="p-0">
				{shown.length === 0 ? (
					<NothingMatches onClear={() => clear(choices, change, setTyped)} />
				) : (
					<Table aria-label={name}>
						<Table.Header variant="compact">
							<Table.Row>
								{columns.map((column, index) => {
									const mine = order?.column === index;
									const Caret = mine && order.down ? CaretDownIcon : CaretUpIcon;
									return (
										<Table.Head
											key={column.label}
											className={column.className}
											aria-sort={mine ? (order.down ? "descending" : "ascending") : undefined}
										>
											{column.sort ? (
												<Button
													variant="ghost"
													size="xs"
													className="-ml-1.5"
													onClick={() => setOrder({ column: index, down: mine && !order.down })}
												>
													{column.label}
													<Caret
														size={12}
														aria-hidden="true"
														className={mine ? "" : "opacity-30"}
													/>
												</Button>
											) : (
												column.label
											)}
										</Table.Head>
									);
								})}
								<Table.Head className="w-0">
									<span className="sr-only">{t("Actions")}</span>
								</Table.Head>
							</Table.Row>
						</Table.Header>
						<Table.Body>
							{shown.slice(0, drawn).map((row) => (
								<Table.Row key={keyOf(row)}>
									{columns.map((column) => (
										<Table.Cell key={column.label} className={column.className}>
											{column.cell(row)}
										</Table.Cell>
									))}
									<Table.Cell className="text-right">{menu(row)}</Table.Cell>
								</Table.Row>
							))}
						</Table.Body>
					</Table>
				)}
			</LayerCard>
			{shown.length > drawn && (
				<div className="mt-4 flex justify-center">
					<Button onClick={() => setDrawn(drawn + ROWS)}>{t("Show more")}</Button>
				</div>
			)}
		</>
	);
}
