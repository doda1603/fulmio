import { Trans } from '@lingui/react/macro';
import { plural, t } from '@lingui/core/macro';
import { locale } from '$lib/i18n/language';
import { useState } from 'react';
import type { ShoppingPurchaseEvent } from '$lib/shoppingListService';
import {
	BADGES,
	BADGE_POINTS,
	POINTS_PER_ITEM,
	TRIP_BONUSES,
	itemsSince,
	periodStart,
	pointsSince,
	topCategories,
	topItems,
	weeklyActivity,
	type ShopperStats,
	type StatsPeriod
} from '$lib/shoppingGamification';
import { Icon } from '../ui/Icon';
import { DialogContent, ShoppingDialog } from './ShoppingDialog';
import { kicker, seg, segOption } from './ui';

interface Props {
	open: boolean;
	events: ShoppingPurchaseEvent[];
	stats: ShopperStats[];
	loading: boolean;
	error: string | null;
	userId: string;
	listTitle: string;
	isShared: boolean;
	onClose: () => void;
}

/** How a person is shown everywhere in here. */
interface Look {
	color: (userId: string) => string;
	name: (entry: ShopperStats) => string;
}

const SERIES_SLOTS = 8;
const WEEKS = 8;
const PERIODS: { id: StatsPeriod; label: string }[] = [
	{ id: 'week', label: t`Woche` },
	{ id: 'month', label: t`Monat` },
	{ id: 'all', label: t`Gesamt` }
];
const MEDALS = ['🥇', '🥈', '🥉'];

const dateFormatter = new Intl.DateTimeFormat(locale, { day: '2-digit', month: '2-digit' });
const heading = `${kicker} m-0 mb-2 px-1`;
const number = (value: number) => value.toLocaleString(locale);

export function ShoppingStats({ open, events, stats, loading, error, userId, listTitle, isShared, onClose }: Props) {
	// Kept while the sheet is closed
	const [period, setPeriod] = useState<StatsPeriod>('month');
	const [week, setWeek] = useState<number | null>(null);

	return (
		<ShoppingDialog open={open} size="lg" onClose={onClose}>
			<DialogContent title={t`Punkte & Statistik`} description={listTitle}>
				<div className="sl-viz flex flex-col gap-5 pt-1">
					{loading && !events.length ? (
						<div className="space-y-3 py-2" aria-label={t`Lade Statistik`}>
							<div className="h-24 animate-pulse rounded-2xl bg-(--sl-fill)" />
							<div className="h-32 animate-pulse rounded-2xl bg-(--sl-fill)" />
						</div>
					) : error && !events.length ? (
						<p className="m-0 rounded-2xl bg-(--sl-down-soft) px-4 py-3 text-sm text-(--sl-down)" role="alert">
							{error}
						</p>
					) : (
						<Statistics events={events} stats={stats} userId={userId} isShared={isShared} period={period} onPeriod={setPeriod} week={week} onWeek={setWeek} />
					)}
				</div>
			</DialogContent>
		</ShoppingDialog>
	);
}

interface StatisticsProps {
	events: ShoppingPurchaseEvent[];
	stats: ShopperStats[];
	userId: string;
	isShared: boolean;
	period: StatsPeriod;
	onPeriod: (period: StatsPeriod) => void;
	week: number | null;
	onWeek: (index: number) => void;
}

function Statistics({ events, stats, userId, isShared, period, onPeriod, week, onWeek }: StatisticsProps) {
	const me = stats.find((entry) => entry.userId === userId);
	const since = periodStart(period);

	/** Color follows the person, never the rank: you first, the others in order of their first purchase. */
	const order = [...stats]
		.sort((a, b) => Number(b.userId === userId) - Number(a.userId === userId) || (a.entries[0]?.at ?? 0) - (b.entries[0]?.at ?? 0))
		.map((entry) => entry.userId);
	const look: Look = {
		color(id) {
			const slot = order.indexOf(id);
			return slot >= 0 && slot < SERIES_SLOTS ? `var(--series-${slot + 1})` : 'var(--series-other)';
		},
		name: (entry) => (entry.userId === userId ? t`${entry.name} (du)` : entry.name)
	};

	return (
		<>
			{me ? (
				<OwnLevel me={me} />
			) : (
				<section className="sl-well rounded-2xl p-4 text-sm text-(--sl-ink-2)">
					<p className="m-0 font-semibold text-(--sl-ink)">{t`Noch keine Punkte`}</p>
					<p className="m-0 mt-1">{t`Hake beim nächsten Einkauf ab, was im Wagen landet: Jeder Artikel bringt ${POINTS_PER_ITEM} Punkte.`}</p>
				</section>
			)}

			<div className={`${seg} w-full`} role="group" aria-label={t`Zeitraum`}>
				{PERIODS.map((option) => (
					<button key={option.id} type="button" className={segOption(period === option.id)} aria-pressed={period === option.id} onClick={() => onPeriod(option.id)}>
						{option.label}
					</button>
				))}
			</div>

			<Ranking stats={stats} since={since} userId={userId} isShared={isShared} look={look} />
			<Weeks events={events} stats={stats} selected={week} onSelect={onWeek} look={look} />
			<Badges earned={new Set(me?.badges.map((entry) => entry.badge.id))} />
			<Favorites events={events} since={since} />

			<details className="sl-well rounded-2xl px-4 py-3 text-sm text-(--sl-ink-2)">
				<summary className="cursor-pointer font-semibold text-(--sl-ink)">{t`So gibt's Punkte`}</summary>
				<ul className="mb-0 mt-2 list-disc space-y-1 pl-5">
					<li>{t`${POINTS_PER_ITEM} Punkte für jeden Artikel, den du abhakst`}</li>
					<li>
						{t`+${TRIP_BONUSES[0].points} ab ${TRIP_BONUSES[0].items} Artikeln in einem Einkauf, weitere +${TRIP_BONUSES[1].points} ab ${TRIP_BONUSES[1].items}`}
					</li>
					<li>{t`+${BADGE_POINTS} für jedes neue Abzeichen`}</li>
					<li>{t`Rückgängig oder Zurückholen innerhalb von 2 Stunden zieht die Punkte wieder ab`}</li>
				</ul>
			</details>
		</>
	);
}

function OwnLevel({ me }: { me: ShopperStats }) {
	const { level, title, progress, next } = me.level;
	const points = number(me.points);
	return (
		<section className="sl-hero rounded-[1.5rem] p-4">
			<div className="flex items-center gap-3">
				<div className="sl-hero-tile flex h-14 w-14 shrink-0 flex-col items-center justify-center rounded-2xl">
					<span className="text-[10px] font-semibold uppercase tracking-wider text-white/60">{t`Level`}</span>
					<span className="sl-display text-[22px] leading-none">{level}</span>
				</div>
				<div className="min-w-0 flex-1">
					<p className="m-0 truncate font-semibold">{title}</p>
					<p className="m-0 text-sm text-white/70">
						<Trans>
							<strong className="font-semibold tabular-nums text-white">{points}</strong> Punkte
						</Trans>
					</p>
				</div>
				{me.streak > 1 && (
					<span className="sl-hero-tile inline-flex shrink-0 items-center gap-1 rounded-full px-2.5 py-1 text-xs font-semibold" title={t`Wochen in Folge eingekauft`}>
						<Icon name="fire" className="h-3.5 w-3.5 text-(--sl-hero-volt)" />
						{t`${me.streak} Wochen`}
					</span>
				)}
			</div>
			<div
				className="mt-3 h-2 overflow-hidden rounded-full bg-white/12"
				role="progressbar"
				aria-label={t`Fortschritt zum nächsten Level`}
				aria-valuemin={0}
				aria-valuemax={100}
				aria-valuenow={Math.round(progress * 100)}
			>
				<div className="h-full rounded-full bg-(--sl-hero-volt) transition-[width] duration-500" style={{ width: `${progress * 100}%` }} />
			</div>
			<p className="m-0 mt-1.5 text-xs text-white/65">
				{next === null ? t`Höchstes Level erreicht` : t`Noch ${number(next - me.points)} Punkte bis Level ${level + 1}`} · {plural(me.items, { one: '# Artikel', other: '# Artikel' })} ·{' '}
				{plural(me.trips, { one: '# Einkauf', other: '# Einkäufe' })}
			</p>
		</section>
	);
}

interface RankingProps {
	stats: ShopperStats[];
	since: number;
	userId: string;
	isShared: boolean;
	look: Look;
}

function Ranking({ stats, since, userId, isShared, look }: RankingProps) {
	const rows = stats
		.map((entry) => ({ entry, points: pointsSince(entry, since), items: itemsSince(entry, since) }))
		.filter((row) => row.items > 0)
		.sort((a, b) => b.points - a.points || b.items - a.items);
	const total = rows.reduce((sum, row) => sum + row.items, 0);
	const alone = rows.length === 1;

	return (
		<section>
			<h3 className={heading}>{t`Rangliste`}</h3>
			{rows.length > 0 ? (
				<ol className="m-0 flex list-none flex-col gap-2 p-0">
					{rows.map(({ entry, points, items }, rank) => {
						const share = (items / total) * 100;
						return (
							<li key={entry.userId} className={`sl-option rounded-2xl px-3 py-2.5 ${entry.userId === userId ? 'sl-option-on' : ''}`}>
								<div className="flex items-center gap-2">
									<span className="w-7 shrink-0 text-center text-lg" aria-label={t`Platz ${rank + 1}`}>
										{alone ? '🏆' : (MEDALS[rank] ?? `${rank + 1}.`)}
									</span>
									<span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: look.color(entry.userId) }} aria-hidden="true" />
									<span className="min-w-0 flex-1 truncate font-medium text-(--sl-ink)">{look.name(entry)}</span>
									<span className="sl-tag shrink-0 rounded-md px-1.5 py-0.5 text-[11px] font-semibold text-(--sl-ink-2)" title={entry.level.title}>
										{t`Lv. ${entry.level.level}`}
									</span>
									<span className="w-16 shrink-0 text-right font-semibold tabular-nums text-(--sl-ink)">{t`${number(points)} P`}</span>
								</div>
								<div className="ml-9 mt-1.5 flex items-center gap-2">
									<div className="h-1.5 flex-1 overflow-hidden rounded-full bg-(--sl-fill)">
										<div className="h-full rounded-full" style={{ width: `${share}%`, backgroundColor: look.color(entry.userId) }} />
									</div>
									<span className="shrink-0 text-xs tabular-nums text-(--sl-ink-3)">
										{plural(items, { one: '# Artikel', other: '# Artikel' })}
										{alone ? '' : ` · ${t`${Math.round(share)} %`}`}
									</span>
								</div>
							</li>
						);
					})}
				</ol>
			) : (
				<p className="sl-well m-0 rounded-2xl px-4 py-3 text-sm text-(--sl-ink-3)">{t`In diesem Zeitraum wurde noch nichts abgehakt.`}</p>
			)}
			{!isShared && <p className="m-0 mt-2 px-1 text-xs text-(--sl-ink-3)">{t`Tipp: Teile die Liste über das Menü → „Teilen & Mitglieder“, dann tretet ihr gegeneinander an.`}</p>}
		</section>
	);
}

interface WeeksProps {
	events: ShoppingPurchaseEvent[];
	stats: ShopperStats[];
	selected: number | null;
	onSelect: (index: number) => void;
	look: Look;
}

/** Weekly activity: stacked columns per shopper */
function Weeks({ events, stats, selected, onSelect, look }: WeeksProps) {
	const weeks = weeklyActivity(events, WEEKS);
	const max = Math.max(1, ...weeks.map((week) => week.total));
	const label = (start: number) => dateFormatter.format(start);

	function detail(index: number): string {
		const { start, total, counts } = weeks[index];
		if (!total) return t`Woche ab ${label(start)}: nichts gekauft`;
		const parts = stats.filter((entry) => counts.get(entry.userId)).map((entry) => `${entry.name} ${counts.get(entry.userId)}`);
		return t`Woche ab ${label(start)}: ${parts.join(' · ')}`;
	}

	return (
		<section>
			<h3 className={heading}>{t`Gekaufte Artikel, letzte ${WEEKS} Wochen`}</h3>
			<div className="flex h-32 items-end gap-1 border-b border-(--sl-line-2)">
				{weeks.map((week, index) => (
					<button
						key={week.start}
						type="button"
						className={`flex h-full flex-1 flex-col items-center justify-end rounded-t-md transition focus-visible:outline-2 focus-visible:outline-(--sl-focus) ${selected === index ? 'bg-(--sl-fill)' : ''}`}
						aria-label={detail(index)}
						onPointerEnter={() => onSelect(index)}
						onClick={() => onSelect(index)}
					>
						{/* Stack grows from the baseline; the top segment gets the rounded data end */}
						<span className="flex w-full max-w-6 flex-col-reverse gap-[2px]" style={{ height: `${(week.total / max) * 100}%` }}>
							{stats
								.filter((entry) => week.counts.get(entry.userId))
								.map((entry, segment, segments) => (
									<span
										key={entry.userId}
										className={`w-full ${segment === segments.length - 1 ? 'rounded-t-[4px]' : ''}`}
										style={{ flexGrow: week.counts.get(entry.userId), backgroundColor: look.color(entry.userId) }}
									/>
								))}
						</span>
					</button>
				))}
			</div>
			<div className="mt-1 flex gap-1 text-[10px] text-(--sl-ink-3)" aria-hidden="true">
				{weeks.map((week, index) => (
					<span key={week.start} className="flex-1 text-center">
						{index % 2 === 1 || index === WEEKS - 1 ? label(week.start) : ''}
					</span>
				))}
			</div>
			<p className="m-0 mt-2 min-h-5 text-xs text-(--sl-ink-2)" aria-live="polite">
				{selected === null ? t`Tippe auf eine Woche für Details.` : detail(selected)}
			</p>
			{stats.length > 1 && (
				<ul className="m-0 mt-2 flex list-none flex-wrap gap-x-4 gap-y-1 p-0 text-xs text-(--sl-ink-2)" aria-label={t`Legende`}>
					{stats.map((entry) => (
						<li key={entry.userId} className="flex items-center gap-1.5">
							<span className="h-2.5 w-2.5 rounded-sm" style={{ backgroundColor: look.color(entry.userId) }} aria-hidden="true" />
							{look.name(entry)}
						</li>
					))}
				</ul>
			)}
		</section>
	);
}

function Badges({ earned }: { earned: ReadonlySet<string> }) {
	return (
		<section>
			<h3 className={`${kicker} m-0 mb-2 flex items-baseline justify-between px-1`}>
				{t`Deine Abzeichen`}
				<span className="font-normal normal-case tracking-normal">
					{t`${earned.size} von ${BADGES.length}`}
				</span>
			</h3>
			<ul className="m-0 grid list-none grid-cols-3 gap-2 p-0">
				{BADGES.map((badge) => {
					const has = earned.has(badge.id);
					return (
						<li key={badge.id} className={`sl-option flex flex-col items-center rounded-2xl px-1.5 py-2.5 text-center ${has ? 'sl-option-on' : ''}`} title={badge.description}>
							<span className={`text-2xl ${has ? '' : 'opacity-30 grayscale'}`} aria-hidden="true">
								{badge.emoji}
							</span>
							<span className={`mt-1 text-xs font-semibold leading-tight ${has ? 'text-(--sl-ink)' : 'text-(--sl-ink-3)'}`}>{badge.label}</span>
							<span className="mt-0.5 text-[10px] leading-tight text-(--sl-ink-3)">{has ? t`geschafft` : badge.description}</span>
						</li>
					);
				})}
			</ul>
		</section>
	);
}

function Favorites({ events, since }: { events: ShoppingPurchaseEvent[]; since: number }) {
	const favorites = topItems(events, since, 5);
	const categories = topCategories(events, since, 4);
	if (!favorites.length) return null;
	return (
		<section>
			<h3 className={heading}>{t`Am häufigsten gekauft`}</h3>
			<ol className="sl-rows sl-well m-0 list-none overflow-hidden rounded-2xl p-0">
				{favorites.map((favorite, index) => (
					<li key={favorite.name} className="sl-row flex items-center gap-3 px-3.5 py-2.5 text-sm">
						<span className="w-4 text-right text-xs tabular-nums text-(--sl-ink-3)">{index + 1}</span>
						<span className="min-w-0 flex-1 truncate text-(--sl-ink)">{favorite.name}</span>
						<span className="tabular-nums text-(--sl-ink-3)">{favorite.count}×</span>
					</li>
				))}
			</ol>
			{categories.length > 0 && (
				<div className="mt-2 flex flex-wrap gap-1.5">
					{categories.map((category) => (
						<span key={category.id} className="sl-tag inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs text-(--sl-ink-2)">
							<Icon name={category.icon} className="h-3.5 w-3.5" />
							{category.label} <span className="tabular-nums text-(--sl-ink-3)">{category.count}</span>
						</span>
					))}
				</div>
			)}
		</section>
	);
}
