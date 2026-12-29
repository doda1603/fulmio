/**
 * Finance plan: numbers, months and texts. Taken over from the standalone finance plan app,
 * behavior unchanged (reference values in financePlan.test.ts).
 *
 * Months are calculated as an index: year × 12 + month (0 = January), as text "2027-03".
 */

import { t } from '@lingui/core/macro';
import { decimalMark } from '../i18n/format';
import { locale } from '../i18n/language';

export const esc = (s: unknown): string =>
	String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string);
export const clamp = (v: number, a: number, b: number): number => Math.min(b, Math.max(a, v));
export const uid = (): string => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
export function sum<T>(arr: Iterable<T>, f: (x: T) => number): number {
	let s = 0;
	for (const x of arr) s += f(x);
	return s;
}

export const MONATE = Array.from({ length: 12 }, (_, m) => new Date(2000, m, 1).toLocaleDateString(locale, { month: 'long' }));
export const MON_KURZ = MONATE.map((name) => name.slice(0, 3));
export const ymToIdx = (s: string): number => {
	const [y, m] = String(s).split('-').map(Number);
	return y * 12 + (m - 1);
};
export const idxToYm = (i: number): string => `${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, '0')}`;
export const monthLong = (i: number): string => `${MONATE[i % 12]} ${Math.floor(i / 12)}`;
export const monthShort = (i: number): string => `${MON_KURZ[i % 12]} ${Math.floor(i / 12)}`;
export const nowIdx = (): number => {
	const d = new Date();
	return d.getFullYear() * 12 + d.getMonth();
};
export const yearOf = (i: number): number => Math.floor(i / 12);

const NF0 = new Intl.NumberFormat(locale, { maximumFractionDigits: 0 });
const NF1 = new Intl.NumberFormat(locale, { maximumFractionDigits: 1 });
const NF2 = new Intl.NumberFormat(locale, { minimumFractionDigits: 0, maximumFractionDigits: 2 });
const NF3 = new Intl.NumberFormat(locale, { maximumFractionDigits: 3 });
const NF6 = new Intl.NumberFormat(locale, { maximumFractionDigits: 6 });
const NFC = new Intl.NumberFormat(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** "€" and "%" stand where the language wants them: "12 €", "€12"; the space in between never breaks */
const VORN = new Intl.NumberFormat(locale, { style: 'currency', currency: 'EUR' }).format(1).startsWith('€');
const euro = (zahl: string): string => (VORN ? `€${zahl}` : `${zahl}\u00a0€`);
const PROZENT = new Intl.NumberFormat(locale, { style: 'percent' }).format(0).slice(1);

type Num = number | null | undefined;
const missing = (v: Num): v is null | undefined => v === null || v === undefined || !isFinite(v);

/** Amount in euros, whole numbers, real minus sign */
export function eur(v: Num, opts: { sign?: boolean } = {}): string {
	if (missing(v)) return '–';
	let r = Math.round(v);
	if (Math.abs(r) < 1) r = 0;
	const s = euro(NF0.format(Math.abs(r)));
	if (r < 0) return '−' + s;
	if (opts.sign && r > 0) return '+' + s;
	return s;
}
export function pct(v: number): string {
	return NF1.format(v) + PROZENT;
}
/** Entered rate (interest, return, increase), more precise than pct: 3.65 % should not show up as 3.7 % */
export function pctSatz(v: number): string {
	return NF3.format(v) + PROZENT;
}
/** Amount in euros with cents, for transfers */
export function eurC(v: Num, opts: { sign?: boolean } = {}): string {
	if (missing(v)) return '–';
	let r = Math.round(v * 100) / 100;
	if (Math.abs(r) < 0.005) r = 0;
	const s = euro(NFC.format(Math.abs(r)));
	if (r < 0) return '−' + s;
	if (opts.sign && r > 0) return '+' + s;
	return s;
}
export function axisEur(v: number): string {
	const a = Math.abs(v);
	const sign = v < 0 ? '−' : '';
	if (a >= 1e6) return sign + t`${NF1.format(a / 1e6)} Mio.`;
	if (a >= 1e3) return sign + t`${NF1.format(a / 1e3)} Tsd.`;
	return sign + NF0.format(a);
}
/**
 * Read a number in German or English notation: 1.234,56 · 1234.56 · 1,5. What can be read both ways
 * ("1.234") counts as it is written in the language.
 */
export function parseNum(input: unknown, mark = decimalMark): number | null {
	if (input === null || input === undefined) return null;
	let s = String(input).trim().replace(/[€%\s\u00a0\u202f']/g, '').replace(/[−–]/g, '-');
	if (s === '' || s === '-') return null;
	const d = s.lastIndexOf('.'),
		c = s.lastIndexOf(',');
	if (d > -1 && c > -1) s = c > d ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '');
	else if (c > -1) {
		const parts = s.split(',');
		s = parts.length > 2 || (mark === '.' && /^-?\d{1,3},\d{3}$/.test(s)) ? parts.join('') : s.replace(',', '.');
	} else if (d > -1 && (s.split('.').length > 2 || mark === ',') && /^-?\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, '');
	const v = Number(s);
	return isFinite(v) ? v : null;
}
export const fmtInput = (v: number | string | null | undefined): string => (v === null || v === undefined || v === '' ? '' : NF2.format(+v));
/** Like fmtInput for percentages: not shortened, because the field is read back on save. 3.875 % would otherwise become 3.88 % */
export const fmtSatz = (v: number | string | null | undefined): string => (v === null || v === undefined || v === '' ? '' : NF6.format(+v));

export function niceTicks(min: number, max: number, count = 5): { lo: number; hi: number; ticks: number[] } {
	if (min === max) {
		max = min + 1;
	}
	const span = max - min;
	const step0 = span / count;
	const mag = Math.pow(10, Math.floor(Math.log10(step0)));
	const norm = step0 / mag;
	const step = (norm < 1.5 ? 1 : norm < 3 ? 2 : norm < 7 ? 5 : 10) * mag;
	const lo = Math.floor(min / step) * step,
		hi = Math.ceil(max / step) * step;
	const ticks: number[] = [];
	for (let v = lo; v <= hi + step / 2; v += step) ticks.push(Math.round(v / step) * step);
	return { lo, hi, ticks };
}

export { NF0, NF1, NF2, NFC };
