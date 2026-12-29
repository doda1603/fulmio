import { plural, t } from '@lingui/core/macro';
import { toInputValue } from '$lib/consumptionFormat';
import { locale } from '$lib/i18n/language';
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { formatDollars, type Spend, type SpendLine } from '$lib/crew/adminApi';
import { useLoaded } from '$lib/react/useLoaded';
import { Problem } from './parts';

/** What the settings of the superadmin and those of a server have in common. */

interface FrameProps<T extends string> {
	title: string;
	/** Without any there is only one page */
	tabs?: readonly { id: T; label: string }[];
	tab?: T;
	/** Leads to the channels on a phone */
	back: ReactNode;
	onTab?: (tab: T) => void;
	children: ReactNode;
}

/** A page of settings in place of the chat */
export function ManageFrame<T extends string>({ title, tabs = [], tab, back, onTab, children }: FrameProps<T>) {
	const list = useRef<HTMLDivElement>(null);
	// On phones they do not fit side by side. Not scrollIntoView, that would move the panes too.
	useLayoutEffect(() => {
		const node = list.current;
		const chosen = node?.querySelector('[aria-selected="true"]');
		if (!node || !chosen) return;
		const box = node.getBoundingClientRect();
		const active = chosen.getBoundingClientRect();
		node.scrollLeft += active.left + active.width / 2 - box.left - box.width / 2;
	}, [tab]);
	return (
		<div className="cw-manage flex min-h-0 flex-1 flex-col">
			<header className="cw-head px-1">
				{back}
				<h2 className="min-w-0 truncate text-lg font-extrabold" style={{ fontStretch: '112%' }}>
					{title}
				</h2>
			</header>
			{tabs.length > 0 && (
				<div ref={list} className="cw-tabs" role="tablist" aria-label={title}>
					{tabs.map((t) => (
						<button key={t.id} type="button" role="tab" aria-selected={t.id === tab} onClick={() => onTab?.(t.id)}>
							{t.label}
						</button>
					))}
				</div>
			)}
			<div className="cw-scroll" role={tabs.length > 0 ? 'tabpanel' : undefined}>
				<div className="mx-auto max-w-3xl space-y-6 p-4 pb-16 md:p-6">{children}</div>
			</div>
		</div>
	);
}

/** A setting that is a number, next to its name */
export function NumberLine({ label, value, mode, onChange }: { label: string; value: string; mode: 'decimal' | 'numeric'; onChange: (value: string) => void }) {
	return (
		<label className="cw-line">
			<span className="min-w-0 flex-1">{label}</span>
			<input className="cw-input cw-number" inputMode={mode} value={value} onChange={(event) => onChange(event.target.value)} />
		</label>
	);
}

/** As somebody would type it */
export const typed = (value: number) => toInputValue(value);

const RANGES = [
	{ days: 1, label: t`Heute` },
	{ days: 7, label: t`7 Tage` },
	{ days: 30, label: t`30 Tage` }
];

/** What the agents have cost. `source` names whose money it is, so that nothing of another account stays on screen. */
export function Costs({ source, load, note }: { source: string; load: (days: number) => Promise<Spend>; note?: string }) {
	const [days, setDays] = useState(1);
	const { data, error } = useLoaded(`${source}-${days}`, () => load(days));
	const total = data?.agent.reduce((sum, line) => sum + line.cost, 0) ?? 0;
	const messages = data?.agent.reduce((sum, line) => sum + line.messages, 0) ?? 0;
	return (
		<>
			<div className="flex gap-1.5" role="group" aria-label={t`Zeitraum`}>
				{RANGES.map((range) => (
					<button key={range.days} type="button" className="cw-chip" aria-pressed={days === range.days} onClick={() => setDays(range.days)}>
						{range.label}
					</button>
				))}
			</div>
			<Problem text={error} />
			{data && (
				<>
					<p>
						<span className="block text-4xl font-extrabold" style={{ fontStretch: '92%' }}>
							{formatDollars(total)}
						</span>
						<span className="cw-note">{plural(messages, { one: 'für # Nachricht', other: 'für # Nachrichten' })}</span>
					</p>
					{note && <p className="cw-note">{note}</p>}
					<Lines title={t`Nach Agent`} lines={data.agent} />
					<Lines title={t`Wer hat es ausgelöst?`} lines={data.payer} note={t`Selbstständige Nachrichten zählen bei dem, der den Kanal angelegt hat.`} />
					<Lines title={t`Nach Kanal`} lines={data.channel} />
					{days > 1 && <Lines title={t`Nach Tag`} lines={data.day.map((line) => ({ ...line, label: new Date(`${line.label}T12:00`).toLocaleDateString(locale, { weekday: 'short', day: 'numeric', month: 'short' }) }))} />}
				</>
			)}
		</>
	);
}

function Lines({ title, lines, note }: { title: string; lines: SpendLine[]; note?: string }) {
	const most = Math.max(...lines.map((line) => line.cost), Number.EPSILON);
	return (
		<section>
			<h3 className="cw-label pb-2">{title}</h3>
			{lines.length === 0 && <p className="cw-note">{t`Noch nichts.`}</p>}
			<ul className="space-y-3">
				{lines.map((line) => (
					<li key={line.key}>
						<div className="flex items-baseline justify-between gap-3">
							<span className="min-w-0 truncate font-medium">{line.label}</span>
							<span className="cw-note shrink-0">{t`${line.messages} Nachr. · ${formatDollars(line.cost)}`}</span>
						</div>
						<div className="cw-bar mt-1" aria-hidden="true">
							<span style={{ width: `${(line.cost / most) * 100}%` }} />
						</div>
					</li>
				))}
			</ul>
			{note && <p className="cw-note pt-2">{note}</p>}
		</section>
	);
}
