import { t } from '@lingui/core/macro';
import type { ReactNode } from 'react';
import { fmtPct } from '$lib/consumptionFormat';
import { card } from './ui';

/** One figure of an evaluation. */
export function StatCard({ label, children }: { label: string; children: ReactNode }) {
	return (
		<div className={`${card} p-4`}>
			<p className="text-xs font-medium text-gray-500 dark:text-gray-400">{label}</p>
			{children}
		</div>
	);
}

/** The figure itself, with its unit in small grey print. */
export function StatValue({ unit, children }: { unit?: string; children: ReactNode }) {
	return (
		<p className="mt-1 text-xl font-bold text-gray-900 dark:text-gray-100">
			{children}
			{unit !== undefined && (
				<>
					{' '}
					<span className="text-sm font-normal text-gray-400">{unit}</span>
				</>
			)}
		</p>
	);
}

/** Change against the year before: more is red, less is green. */
export function YearOverYear({ percent, known, unknown }: { percent: number | null | undefined; known?: string; unknown?: string }) {
	const note = percent != null ? known : unknown;
	return (
		<StatCard label={t`ggü. Vorjahr`}>
			{percent != null ? (
				<p className={`mt-1 text-xl font-bold ${percent > 0 ? 'text-red-600 dark:text-red-400' : 'text-emerald-600 dark:text-emerald-400'}`}>
					{percent > 0 ? '↑' : '↓'} {fmtPct(Math.abs(percent) / 100)}
				</p>
			) : (
				<p className="mt-1 text-xl font-bold text-gray-300 dark:text-gray-600">–</p>
			)}
			{note && <p className="text-[11px] text-gray-400">{note}</p>}
		</StatCard>
	);
}
