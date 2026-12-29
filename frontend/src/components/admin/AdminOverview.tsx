import { plural, t } from '@lingui/core/macro';
import { useState } from 'react';
import { activeInvites, attentionItems, countryFlag, countryName, foldRanking, memoryShare, summarizeUsers, usageByUser, usageName, type AttentionItem, type AttentionTone, type RankRow } from '$lib/adminInsights';
import { adminService, type ModuleUsageStats, type VisitorStats } from '$lib/adminService';
import { useLoaded } from '$lib/react/useLoaded';
import { PageLink } from '../ui/PageLink';
import { LineIcon, PageHeader, ReloadButton, StatTile, StatusPill } from './parts';
import { RankCard } from './RankCard';
import { UsageHeatmap } from './UsageHeatmap';
import { card, cardTitle, muted, TONE } from './ui';

type UsagePeriod = 'today' | 'yesterday' | '7days' | '30days';
type VisitorPeriod = 'today' | 'yesterday' | '7days';

const USAGE_PERIODS: { value: UsagePeriod; label: string }[] = [
	{ value: 'today', label: t`Heute` },
	{ value: 'yesterday', label: t`Gestern` },
	{ value: '7days', label: t`7 Tage` },
	{ value: '30days', label: t`30 Tage` }
];
const VISITOR_PERIODS: { value: VisitorPeriod; label: string }[] = [
	{ value: 'today', label: t`Heute` },
	{ value: 'yesterday', label: t`Gestern` },
	{ value: '7days', label: t`7 Tage` }
];
const SHOWN_MODULES = 9;
const SHOWN_COUNTRIES = 7;

const ATTENTION_LABEL: Record<AttentionTone, string> = { critical: t`Störung`, warning: t`Prüfen`, info: t`Hinweis` };

function moduleRanking(stats: ModuleUsageStats): RankRow[] {
	return foldRanking(
		(stats.totals ?? []).map((row) => ({ key: row.module, label: usageName(row.module), value: row.calls })),
		SHOWN_MODULES
	);
}

function countryRanking(stats: VisitorStats): RankRow[] {
	return foldRanking(
		(stats.countries ?? []).map((c) => ({
			key: c.country_code,
			label: countryName(c.country_code),
			value: c.count,
			icon: countryFlag(c.country_code)
		})),
		SHOWN_COUNTRIES
	);
}

export function AdminOverview() {
	// Bumped by the button, every source loads again. Each has its own request:
	// one that fails must not take the whole page down.
	const [round, setRound] = useState(0);
	const [usagePeriod, setUsagePeriod] = useState<UsagePeriod>('7days');
	const [visitorPeriod, setVisitorPeriod] = useState<VisitorPeriod>('today');
	const [visitorsToday, setVisitorsToday] = useState<VisitorStats | null>(null);

	const status = useLoaded(`${round}`, adminService.getStatus);
	const users = useLoaded(`${round}`, adminService.listUsers);
	const invites = useLoaded(`${round}`, adminService.listInvites);
	const usage = useLoaded(`${usagePeriod}/${round}`, () => adminService.getModuleUsage(usagePeriod));
	const visitors = useLoaded(`${visitorPeriod}/${round}`, async () => {
		const stats = await adminService.getVisitorStats(visitorPeriod);
		if (visitorPeriod === 'today') setVisitorsToday(stats);
		return stats;
	});

	const loading = status.pending || users.pending || invites.pending;
	const allInvites = invites.data ?? [];
	const summary = summarizeUsers(users.data ?? []);
	const registrations = allInvites.reduce((sum, i) => sum + i.use_count, 0);
	const attention = attentionItems({ status: status.data, invites: allInvites });
	const databaseOk = status.data?.database === 'ok';
	const healthy = databaseOk && (memoryShare(status.data?.runtime) ?? 0) < 0.85;
	const countries = visitorsToday?.countries?.filter((c) => c.country_code !== 'XX').length ?? 0;

	const usageStats = usage.error ? null : usage.data;
	const usageRows = usageByUser(usageStats);
	const calls = usageStats?.totals?.reduce((sum, row) => sum + row.calls, 0) ?? 0;
	const visits = visitors.data?.total ?? 0;

	return (
		<div className="space-y-4 sm:space-y-5">
			<PageHeader title={t`Übersicht`} subtitle={t`Was gerade in Fulmio passiert`}>
				<ReloadButton loading={loading} onClick={() => setRound(round + 1)} aria-label={t`Aktualisieren`}>
					<span className="hidden sm:inline">{t`Aktualisieren`}</span>
				</ReloadButton>
			</PageHeader>

			<div className="grid grid-cols-2 gap-3 lg:grid-cols-4 lg:gap-4">
				<StatTile label="System" href="/admin/status" loading={loading} detail={databaseOk ? t`Datenbank verbunden` : t`Datenbank prüfen`}>
					{healthy ? <StatusPill tone="good" label={t`Läuft`} /> : <StatusPill tone="critical" label={t`Prüfen`} />}
				</StatTile>
				<StatTile label={t({ message: 'Benutzer', context: 'several' })} href="/admin/users" value={summary.total} detail={t`${summary.activeToday} aktiv in 24 Std.`} loading={loading} />
				<StatTile label={t`Besucher heute`} value={visitorsToday?.total ?? 0} detail={countries > 0 ? plural(countries, { one: '# Land', other: '# Länder' }) : t`Länder unbekannt`} loading={visitors.pending && !visitorsToday} />
				<StatTile label={t`Offene Einladungen`} href="/admin/invites" value={activeInvites(allInvites).length} detail={t`${registrations} registriert`} loading={loading} />
			</div>

			{attention.length > 0 && <Attention items={attention} />}

			<div className="grid gap-4 xl:grid-cols-[3fr_2fr]">
				<RankCard
					id="admin-usage"
					title={t`Modulnutzung`}
					total={plural(calls, { one: '# Aufrufe', other: '# Aufrufe' })}
					periods={USAGE_PERIODS}
					period={usagePeriod}
					periodLabel={t`Zeitraum der Modulnutzung`}
					onPeriod={setUsagePeriod}
					rows={usageStats && moduleRanking(usageStats)}
					pending={usage.pending}
					error={usage.error}
					label={t`Aufrufe je Modul`}
					empty={t`Keine Nutzungsdaten im gewählten Zeitraum.`}
					lines={6}
				/>
				<RankCard
					id="admin-visitors"
					title={t`Besucher`}
					// Two days cannot be told to have had the same visitor, see TrackVisit on the server
					total={visitorPeriod === '7days' ? plural(visits, { one: '# Besucher, je Tag gezählt', other: '# Besucher, je Tag gezählt' }) : plural(visits, { one: '# Besucher', other: '# Besucher' })}
					periods={VISITOR_PERIODS}
					period={visitorPeriod}
					periodLabel={t`Zeitraum der Besucher`}
					onPeriod={setVisitorPeriod}
					rows={visitors.data && countryRanking(visitors.data)}
					pending={visitors.pending}
					error={visitors.error}
					label={t`Besucher je Land`}
					empty={t`Keine Besucher im gewählten Zeitraum.`}
					lines={4}
				/>
			</div>

			{usageRows.length > 0 && <UsageHeatmap rows={usageRows} modules={usageStats?.totals?.map((row) => row.module) ?? []} />}
		</div>
	);
}

function Attention({ items }: { items: AttentionItem[] }) {
	return (
		<section className={`${card} p-1.5`} aria-labelledby="admin-attention">
			<h2 id="admin-attention" className={`${cardTitle} px-2.5 pb-1 pt-2`}>
				{t`Braucht Aufmerksamkeit`}
			</h2>
			<ul className="m-0 list-none p-0">
				{items.map((item) => (
					<li key={item.id}>
						<PageLink href={item.href} className="flex items-center gap-3 rounded-xl px-2.5 py-2 no-underline transition hover:bg-gray-50 dark:hover:bg-gray-800/60">
							<span className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-semibold ${TONE[item.tone]}`}>{ATTENTION_LABEL[item.tone]}</span>
							<span className="min-w-0 flex-1">
								<span className="block truncate text-sm font-medium text-gray-900 dark:text-gray-100">{item.title}</span>
								<span className={`${muted} block truncate`}>{item.detail}</span>
							</span>
							<LineIcon className="h-4 w-4 shrink-0 text-gray-400" path="M9 5l7 7-7 7" />
						</PageLink>
					</li>
				))}
			</ul>
		</section>
	);
}
