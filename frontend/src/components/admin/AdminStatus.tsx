import { useState } from 'react';
import { version } from '../../../package.json';
import { formatDuration, memoryShare } from '$lib/adminInsights';
import { adminService, type SystemRuntime, type SystemStatus } from '$lib/adminService';
import { useLoaded } from '$lib/react/useLoaded';
import { PageHeader, ReloadButton, StatusPill } from './parts';
import { card, cardTitle, muted } from './ui';

const MEMORY_WARNING = 0.85;

function headline(failed: boolean, status: SystemStatus | undefined, memoryTight: boolean): string {
	if (failed) return 'Backend nicht erreichbar';
	if (status?.database === 'error') return 'Datenbank nicht erreichbar';
	if (memoryTight) return 'Speicher fast voll';
	return 'Alle Systeme laufen';
}

export function AdminStatus() {
	const [round, setRound] = useState(0);
	const { data, pending, error } = useLoaded(`${round}`, async () => ({ status: await adminService.getStatus(), checkedAt: new Date() }));
	const status = data?.status;
	const memoryTight = (memoryShare(status?.runtime) ?? 0) >= MEMORY_WARNING;
	const healthy = !error && status?.database === 'ok' && !memoryTight;

	return (
		<div className="space-y-4 sm:space-y-5">
			<PageHeader title="System" subtitle="Backend und Datenbank">
				<ReloadButton loading={pending} onClick={() => setRound(round + 1)}>
					Prüfen
				</ReloadButton>
			</PageHeader>

			{pending && !status ? (
				<div className="h-20 animate-pulse rounded-2xl bg-gray-200/80 dark:bg-gray-700/60" aria-hidden="true" />
			) : (
				<section className={`${card} flex items-center gap-3 p-4`} aria-live="polite">
					<StatusPill tone={healthy ? 'good' : 'critical'} label={healthy ? 'OK' : 'Störung'} />
					<div className="min-w-0">
						<p className="m-0 text-base font-semibold text-gray-900 dark:text-white">{headline(!!error, status, memoryTight)}</p>
						{status?.details ? (
							<p className={`${muted} m-0 break-words`}>{status.details}</p>
						) : (
							data && (
								<p className={`${muted} m-0`}>Geprüft um {data.checkedAt.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit', second: '2-digit' })} Uhr</p>
							)
						)}
					</div>
				</section>
			)}

			{status && (
				<div className="grid gap-4 md:grid-cols-2">
					<section className={`${card} p-4`} aria-labelledby="status-memory">
						<h2 id="status-memory" className={cardTitle}>
							Server
						</h2>
						{status.runtime ? <Runtime runtime={status.runtime} memoryTight={memoryTight} /> : <p className={`${muted} m-0 mt-2`}>Diese Backend-Version liefert noch keine Laufzeitwerte.</p>}
					</section>

					<section className={`${card} p-4`} aria-labelledby="status-database">
						<h2 id="status-database" className={cardTitle}>
							Datenbank
						</h2>
						<dl className="m-0 mt-2">
							<Row name="Status" value={status.database === 'ok' ? 'Verbunden' : 'Fehler'} />
							{status.database_ping_ms != null && <Row name="Antwortzeit" value={`${status.database_ping_ms} ms`} />}
							{status.user_count != null && <Row name="Benutzer" value={status.user_count.toLocaleString('de-DE')} />}
						</dl>
					</section>
				</div>
			)}

			<p className={`${muted} m-0`}>App-Version {version}</p>
		</div>
	);
}

function Runtime({ runtime, memoryTight }: { runtime: SystemRuntime; memoryTight: boolean }) {
	const memory = memoryShare(runtime);
	return (
		<>
			{memory !== null && (
				<div className="mt-3">
					<div className="flex items-baseline justify-between gap-3">
						<span className="text-sm text-gray-600 dark:text-gray-400">Speicher</span>
						<span className="text-sm font-medium tabular-nums text-gray-900 dark:text-gray-100">
							{Math.round(runtime.heap_mb)} von {Math.round(runtime.memory_limit_mb ?? 0)} MB
						</span>
					</div>
					<div
						className={`mt-1.5 h-2 overflow-hidden rounded-full ${memoryTight ? 'bg-red-100 dark:bg-red-500/15' : 'bg-indigo-100 dark:bg-indigo-500/15'}`}
						role="meter"
						aria-label="Speicher"
						aria-valuemin={0}
						aria-valuemax={100}
						aria-valuenow={Math.round(memory * 100)}
					>
						<div className={`h-full rounded-full ${memoryTight ? 'bg-red-500' : 'bg-indigo-500'}`} style={{ width: `${Math.min(memory, 1) * 100}%` }} />
					</div>
				</div>
			)}
			<dl className="m-0 mt-2">
				<Row name="Laufzeit" value={formatDuration(runtime.uptime_seconds)} />
				<Row name="Vom System belegt" value={`${Math.round(runtime.sys_mb)} MB`} />
				<Row name="Goroutinen" value={String(runtime.goroutines)} />
				<Row name="Go" value={runtime.go_version.replace(/^go/, '')} />
			</dl>
		</>
	);
}

function Row({ name, value }: { name: string; value: string }) {
	return (
		<div className="flex items-baseline justify-between gap-4 py-1.5">
			<dt className="text-sm text-gray-600 dark:text-gray-400">{name}</dt>
			<dd className="m-0 min-w-0 truncate text-sm font-medium tabular-nums text-gray-900 dark:text-gray-100">{value}</dd>
		</div>
	);
}
