/**
 * Parsing for the quick-add field: "2 Milch", "ca. 500g Hack", "Eier 10 Stück", "Brot, Butter; Käse".
 */

import { language } from './i18n/language';
import type { Language } from './i18n/languages';
import { de, en, METRIC, type AmountWords } from './shoppingAmounts';

export interface ParsedItem {
	name: string;
	quantity: string | null;
}

const METRIC_UNITS = new Set(METRIC);

const FRACTIONS: Record<string, string> = { '1/2': '½', '1/3': '⅓', '2/3': '⅔', '1/4': '¼', '3/4': '¾' };

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** Longest first, or "g" would win over "gläser". */
const anyOf = (words: string[]) =>
	words
		.slice()
		.sort((a, b) => b.length - a.length)
		.map(escape)
		.join('|');

const FRACTION = Object.keys(FRACTIONS).join('|');

/** Everything to read amounts with, built once per language */
function patternsOf(words: AmountWords) {
	const wordNumber = anyOf(Object.keys(words.numbers));
	const number = `(?:\\d+\\s+)?(?:${FRACTION})|\\d*[½⅓⅔¼¾]|\\d+(?:[.,]\\d+)?|${wordNumber}`;
	const of = words.of ? `(?:\\s+${words.of}(?=\\s))?` : '';
	// An amount: "2", "ca. 500g", "2-3 Bund", "2x 500g", "3 Dosen à 400 g"
	const amount =
		`(?<about>(?:${words.about})\\s*|~\\s*)?` +
		`(?<from>${number})(?:\\s*(?:-|–|${words.to})\\s*(?<to>${number}))?` +
		`(?:\\s*(?<unit>${anyOf(words.units)})\\.?(?![\\p{L}]))?` +
		`(?:\\s*(?:(?:[x×*]|${words.each})\\s*)?(?<size>\\d+(?:[.,]\\d+)?)\\s*(?<sizeUnit>${anyOf(METRIC)})\\.?(?![\\p{L}]))?`;
	// "6er Pack", "2x 10er"
	const multipack = `(?:(?<count>\\d+|${wordNumber})\\s*x?\\s+)?${words.multipack}`;
	return {
		words,
		leading: new RegExp(`^${amount}${of}\\s+(?<name>.+)$`, 'iu'),
		trailing: new RegExp(`^(?<name>.+?)\\s+(?:[x×]\\s*)?${amount}$`, 'iu'),
		leadingMultipack: new RegExp(`^${multipack}\\s+(?<name>.+)$`, 'iu'),
		trailingMultipack: new RegExp(`^(?<name>.+?)\\s+${multipack}$`, 'iu')
	};
}
type Patterns = ReturnType<typeof patternsOf>;

const PATTERNS: Record<Language, Patterns> = { de: patternsOf(de), en: patternsOf(en) };

/** Without a unit nobody buys that many: "Mehl 550". */
const MAX_PLAIN_COUNT = 99;
/** Bullets and check boxes of pasted lists. */
const BULLET = /^(?:[-–•*▪◦☐☑]|\[[ x]?\])\s+/iu;

function formatNumber(raw: string, { numbers }: AmountWords): string {
	const word = numbers[raw.toLowerCase()];
	if (word) return word;
	return raw.replace(/\s*(\d\/\d)$/, (_, fraction: string) => FRACTIONS[fraction]);
}

function formatUnit(number: string, rawUnit: string | undefined): string {
	if (!rawUnit || rawUnit.toLowerCase() === 'x' || rawUnit === '×') return number;
	// Metric units stick to the number ("500g"), everything else gets a space ("2 Packungen")
	const unit = rawUnit.toLowerCase();
	return METRIC_UNITS.has(unit) ? `${number}${/^l(tr|iter|itre)/.test(unit) ? 'l' : unit}` : `${number} ${rawUnit}`;
}

/** "2x 500g", "3 Dosen à 400g" */
function withSize(amount: string, size: string, { eachLabel }: AmountWords): string {
	return /\p{L}/u.test(amount) ? `${amount}${eachLabel}${size}` : `${amount}x ${size}`;
}

function formatAmount(groups: Record<string, string | undefined>, words: AmountWords): string {
	const { about, from, to, unit, size, sizeUnit } = groups;
	const number = to ? `${formatNumber(from!, words)}-${formatNumber(to, words)}` : formatNumber(from!, words);
	const amount = `${about ? words.aboutLabel : ''}${formatUnit(number, unit)}`;
	return size ? withSize(amount, formatUnit(size, sizeUnit), words) : amount;
}

function formatMultipack({ count, multi, multi2, pack }: Record<string, string | undefined>, words: AmountWords): string {
	const packs = words.multipackLabel((multi ?? multi2)!, pack && capitalize(pack.toLowerCase()));
	const number = count ? formatNumber(count, words) : '1';
	return number === '1' ? packs : `${number}x ${packs}`;
}

function capitalize(name: string): string {
	return name.charAt(0).toLocaleUpperCase('de-DE') + name.slice(1);
}

function item(name: string, quantity: string | null): ParsedItem {
	return { name: capitalize(name.replace(/\s*[:–-]$/, '')), quantity };
}

/** The amount at the end, unless the number is part of the name. */
function trailingAmount(text: string, { trailing, words }: Patterns): RegExpExecArray | null {
	const match = trailing.exec(text);
	if (!match) return null;
	const { name, from, unit, size } = match.groups!;
	if (words.namedNumber.test(name)) return null;
	if (!unit && !size && Number(from.replace(',', '.')) > MAX_PLAIN_COUNT) return null;
	return match;
}

export const parseItemInput = (raw: string): ParsedItem => parseItemInputIn(language, raw);

export function parseItemInputIn(into: Language, raw: string): ParsedItem {
	const patterns = PATTERNS[into];
	const { words, leadingMultipack, trailingMultipack } = patterns;
	const text = words.half(
		raw
			.replace(/\s+/g, ' ')
			.trim()
			.replace(BULLET, '')
			// "Hack (500g)"
			.replace(/\s*\(([^()]*\d[^()]*)\)$/, ' $1')
	);
	if (!text) return { name: '', quantity: null };

	const vague = words.vague.exec(text)?.groups;
	if (vague) return item(vague.name, vague.amount.toLowerCase());

	const multipack = (leadingMultipack.exec(text) ?? trailingMultipack.exec(text))?.groups;
	if (multipack) return item(multipack.name, formatMultipack(multipack, words));

	const leading = patterns.leading.exec(text)?.groups;
	if (leading) {
		const amount = formatAmount(leading, words);
		// "2 Cola 1,5l"
		const size = METRIC_UNITS.has(leading.unit?.toLowerCase() ?? '') || leading.size ? null : trailingAmount(leading.name, patterns)?.groups;
		if (size && !size.about && !size.to && !size.size && METRIC_UNITS.has(size.unit?.toLowerCase() ?? '')) {
			return item(size.name, withSize(amount, formatAmount(size, words), words));
		}
		return item(leading.name, amount);
	}

	const trailing = trailingAmount(text, patterns)?.groups;
	if (trailing) return item(trailing.name, formatAmount(trailing, words));
	return item(text, null);
}

/** Splits pasted or typed lists at line breaks, semicolons and commas (but not decimal commas like "1,5l"). */
export function splitItemInput(raw: string): string[] {
	return raw
		.split(/\r?\n|;|,(?!\d)|(?<!\d),/)
		.map((part) => part.trim())
		.filter(Boolean);
}

// ---------- Search ----------

export function normalizeForSearch(value: string): string {
	return value
		.toLowerCase()
		.replace(/ä/g, 'ae')
		.replace(/ö/g, 'oe')
		.replace(/ü/g, 'ue')
		.replace(/ß/g, 'ss')
		.trim();
}

export function editDistance(a: string, b: string): number {
	const prev = Array.from({ length: b.length + 1 }, (_, i) => i);
	for (let i = 1; i <= a.length; i++) {
		let diagonal = prev[0];
		prev[0] = i;
		for (let j = 1; j <= b.length; j++) {
			const above = prev[j];
			prev[j] = Math.min(prev[j] + 1, prev[j - 1] + 1, diagonal + (a[i - 1] === b[j - 1] ? 0 : 1));
			diagonal = above;
		}
	}
	return prev[b.length];
}

/** 0 means no match; higher is better. Tolerates small typos ("Joghut" finds "Joghurt"). */
export function matchScore(query: string, candidate: string): number {
	const q = normalizeForSearch(query);
	const c = normalizeForSearch(candidate);
	if (!q) return 0;
	if (c === q) return 100;
	if (c.startsWith(q)) return 80;
	if (c.split(/[\s-]+/).some((word) => word.startsWith(q))) return 70;
	if (c.includes(q)) return 60;
	if (q.length >= 4) {
		const allowed = q.length >= 7 ? 2 : 1;
		const prefixDistance = Math.min(
			editDistance(q, c.slice(0, q.length)),
			editDistance(q, c.slice(0, q.length + 1)),
			editDistance(q, c.slice(0, Math.max(0, q.length - 1)))
		);
		if (prefixDistance <= allowed) return 40 - prefixDistance * 5;
	}
	return 0;
}

export interface RankableItem {
	name: string;
	purchase_count?: number;
	updated_at: string;
}

/** Ranks items by match quality, then by how often and how recently they were bought. */
export function rankSuggestions<T extends RankableItem>(query: string, items: T[], limit: number): T[] {
	const now = Date.now();
	return items
		.map((item) => {
			const score = matchScore(query, item.name);
			const ageDays = Math.max(0, (now - new Date(item.updated_at).getTime()) / 86_400_000);
			const usage = Math.log2(1 + (item.purchase_count ?? 0)) * 4 + Math.max(0, 10 - ageDays / 3);
			return { item, score, rank: score + usage };
		})
		.filter((entry) => entry.score > 0)
		.sort((a, b) => b.rank - a.rank)
		.slice(0, limit)
		.map((entry) => entry.item);
}

/** Items that are bought most often (and recently), for the quick-add chips. */
export function frequentItems<T extends RankableItem>(items: T[], limit: number): T[] {
	const now = Date.now();
	return [...items]
		.sort((a, b) => {
			const weight = (item: T) =>
				(item.purchase_count ?? 0) * 10 - (now - new Date(item.updated_at).getTime()) / 86_400_000;
			return weight(b) - weight(a);
		})
		.slice(0, limit);
}
