import { t } from '@lingui/core/macro';
import { useState, type ComponentProps, type ReactNode } from 'react';
import { MONATE, nowIdx, parseNum, yearOf, ymToIdx } from '$lib/financePlan/format';
import type { Sim } from '$lib/financePlan/simulate';
import { inhaltMarkieren } from './zeiger';

/* Fields that several tabs and panels need. No CSS of its own: finanzplan.css. */

/**
 * A field in a tab: it applies as soon as you leave it or press Enter. Until then it shows what is typed,
 * afterwards again the value of the plan as the plan writes it ("1500" becomes "1.500").
 */
export function Eingabe({ wert, onFertig, markieren = false, ...rest }: { wert: string; onFertig: (text: string) => void; markieren?: boolean } & Omit<ComponentProps<'input'>, 'value' | 'onChange' | 'onBlur' | 'onFocus'>) {
	const [entwurf, setEntwurf] = useState<string | null>(null);
	return (
		<input
			{...rest}
			value={entwurf ?? wert}
			onChange={(e) => setEntwurf(e.target.value)}
			onBlur={() => {
				setEntwurf(null);
				if (entwurf !== null && entwurf !== wert) onFertig(entwurf);
			}}
			onFocus={(e) => markieren && inhaltMarkieren(e.target)}
			onKeyDown={rest.onKeyDown ?? verlassenMitEnter}
		/>
	);
}
export function verlassenMitEnter(e: { key: string; preventDefault(): void; currentTarget: HTMLInputElement }): void {
	if (e.key !== 'Enter') return;
	e.preventDefault();
	e.currentTarget.blur();
}

/** Number from a field, empty or unreadable counts as 0 */
export const zahl = (text: string): number => parseNum(text) ?? 0;

/** A field with its unit after it */
export function Affix({ einheit, breite, children }: { einheit: string; breite?: number; children: ReactNode }) {
	return (
		<div className="affix" style={breite ? { maxWidth: breite } : undefined}>
			{children}
			<i>{einheit}</i>
		</div>
	);
}

function waehlbareJahre(y: number | null, range: { y0: number; y1: number } | null | undefined, sim: Sim | null | undefined): number[] {
	const ny = yearOf(nowIdx());
	const ende = sim?.rows.length ? yearOf(sim.rows[sim.rows.length - 1].mi) : ny + 40;
	const y0 = range ? Math.min(range.y0, y ?? range.y0) : Math.min(ny - 6, y ?? ny);
	const y1 = range ? Math.max(range.y1, y ?? range.y1) : Math.max(ny + 40, ende, y ?? ny);
	return Array.from({ length: y1 - y0 + 1 }, (_, i) => y0 + i);
}

/**
 * Month and year as two select fields. `onWahl` receives `JJJJ-MM`, or null as long as nothing is selected;
 * `vollstaendig` is false while only one of the two is there.
 */
export function MonatWahl({
	wert,
	onWahl,
	optional = false,
	range,
	sim,
}: {
	wert: string | null;
	onWahl: (ym: string | null, vollstaendig: boolean) => void;
	/** "offen" is allowed */
	optional?: boolean;
	range?: { y0: number; y1: number } | null;
	/** determines the last selectable year (end of the calculation) */
	sim?: Sim | null;
}) {
	/** only month or year selected so far, the other is still missing */
	const [halb, setHalb] = useState<{ m: string; y: string } | null>(null);
	const idx = wert ? ymToIdx(wert) : null;
	const gezeigt = halb ?? { m: idx === null ? '' : String((idx % 12) + 1), y: idx === null ? '' : String(yearOf(idx)) };

	function waehlen(change: { m?: string; y?: string }) {
		const { m, y } = { ...gezeigt, ...change };
		const vollstaendig = !m === !y;
		setHalb(vollstaendig ? null : { m, y });
		onWahl(m && y ? `${y}-${m.padStart(2, '0')}` : null, vollstaendig);
	}
	return (
		<div className="mp">
			<select className="input" aria-label={t`Monat`} value={gezeigt.m} onChange={(e) => waehlen({ m: e.target.value })}>
				{optional && <option value="">{t({ message: 'offen', context: 'no month' })}</option>}
				{MONATE.map((m, i) => (
					<option key={m} value={String(i + 1)}>
						{m}
					</option>
				))}
			</select>
			<select className="input" aria-label={t`Jahr`} value={gezeigt.y} onChange={(e) => waehlen({ y: e.target.value })}>
				{optional && <option value="">–</option>}
				{waehlbareJahre(idx === null ? null : yearOf(idx), range, sim).map((j) => (
					<option key={j} value={String(j)}>
						{j}
					</option>
				))}
			</select>
		</div>
	);
}
