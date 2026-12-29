/**
 * Parsing for the quick-add field: "2 Milch", "ca. 500g Hack", "Eier 10 Stück", "Brot, Butter; Käse".
 */

export interface ParsedItem {
	name: string;
	quantity: string | null;
}

const UNITS = [
	'x', '×', 'stk', 'stk.', 'stück', 'stücke', 'st', 'st.', 'kg', 'g', 'gr', 'l', 'ltr', 'liter', 'ml', 'cl', 'cm',
	'pfund', 'pfd', 'pck', 'pck.', 'pkg', 'pack', 'packs', 'packung', 'packungen', 'päckchen', 'paket', 'pakete',
	'dose', 'dosen', 'flasche', 'flaschen', 'fl', 'fl.', 'bund', 'beutel', 'becher', 'glas', 'gläser', 'gläschen',
	'kiste', 'kisten', 'kasten', 'kästen', 'karton', 'kartons', 'sack', 'säcke', 'tüte', 'tüten', 'netz', 'netze',
	'schale', 'schalen', 'schachtel', 'schachteln', 'tafel', 'tafeln', 'rolle', 'rollen', 'scheibe', 'scheiben',
	'kopf', 'köpfe', 'stange', 'stangen', 'zehe', 'zehen', 'knolle', 'knollen', 'laib', 'tube', 'tuben', 'topf',
	'töpfe', 'eimer', 'würfel', 'zweig', 'zweige', 'dutzend', 'paar', 'el', 'tl', 'prise', 'prisen'
];

const METRIC = ['kg', 'g', 'gr', 'l', 'ltr', 'liter', 'ml', 'cl'];
const METRIC_UNITS = new Set(METRIC);

const NUMBER_WORDS: Record<string, string> = {
	ein: '1', eine: '1', einen: '1', zwei: '2', drei: '3', vier: '4', fünf: '5', sechs: '6',
	sieben: '7', acht: '8', neun: '9', zehn: '10', elf: '11', zwölf: '12',
	halbe: '½', halber: '½', halbes: '½', halben: '½', anderthalb: '1½', eineinhalb: '1½', zweieinhalb: '2½'
};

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
const NUMBER = `(?:\\d+\\s+)?(?:${FRACTION})|\\d*[½⅓⅔¼¾]|\\d+(?:[.,]\\d+)?|${anyOf(Object.keys(NUMBER_WORDS))}`;
const UNIT = anyOf(UNITS);

// An amount: "2", "ca. 500g", "2-3 Bund", "2x 500g", "3 Dosen à 400 g"
const AMOUNT =
	`(?<about>(?:ca\\.?|circa|etwa|ungefähr|rund)\\s*|~\\s*)?` +
	`(?<from>${NUMBER})(?:\\s*(?:-|–|bis|oder)\\s*(?<to>${NUMBER}))?` +
	`(?:\\s*(?<unit>${UNIT})\\.?(?![\\p{L}]))?` +
	`(?:\\s*(?:[x×*à]\\s*)?(?<size>\\d+(?:[.,]\\d+)?)\\s*(?<sizeUnit>${anyOf(METRIC)})\\.?(?![\\p{L}]))?`;
// "6er Pack", "2x 10er"
const MULTIPACK = `(?:(?<count>\\d+|${anyOf(Object.keys(NUMBER_WORDS))})\\s*x?\\s+)?(?<multi>\\d{1,2}|100)er(?:[\\s-]*(?<pack>pack|packung|karton|kiste|kasten|träger|set))?`;

const LEADING = new RegExp(`^${AMOUNT}\\s+(?<name>.+)$`, 'iu');
const TRAILING = new RegExp(`^(?<name>.+?)\\s+(?:[x×]\\s*)?${AMOUNT}$`, 'iu');
const LEADING_MULTIPACK = new RegExp(`^${MULTIPACK}\\s+(?<name>.+)$`, 'iu');
const TRAILING_MULTIPACK = new RegExp(`^(?<name>.+?)\\s+${MULTIPACK}$`, 'iu');
// "ein paar Äpfel", but "ein Paar Wiener" is a pair
const VAGUE = /^(?<amount>[Ee]in paar|[Ee]inige|[Mm]ehrere|[Ee]twas|[Ee]in bisschen|[Ee]in wenig)\s+(?<name>.+)$/u;
/** A number after these belongs to the name: "Windeln Größe 4", "Mehl Type 405", "Tabs 3 in 1". */
const NAMED_NUMBER = /(?:^|\s)(?:größe|gr\.?|type?|nr\.?|stufe|lsf|vitamin(?:\s\p{L})?|omega|in)$/iu;
/** Without a unit nobody buys that many: "Mehl 550". */
const MAX_PLAIN_COUNT = 99;
/** Bullets and check boxes of pasted lists. */
const BULLET = /^(?:[-–•*▪◦☐☑]|\[[ x]?\])\s+/iu;

function formatNumber(raw: string): string {
	const word = NUMBER_WORDS[raw.toLowerCase()];
	if (word) return word;
	return raw.replace(/\s*(\d\/\d)$/, (_, fraction: string) => FRACTIONS[fraction]);
}

function formatUnit(number: string, rawUnit: string | undefined): string {
	if (!rawUnit || rawUnit.toLowerCase() === 'x' || rawUnit === '×') return number;
	// Metric units stick to the number ("500g"), everything else gets a space ("2 Packungen")
	const unit = rawUnit.toLowerCase();
	return METRIC_UNITS.has(unit) ? `${number}${unit === 'ltr' || unit === 'liter' ? 'l' : unit}` : `${number} ${rawUnit}`;
}

/** "2x 500g", "3 Dosen à 400g" */
function withSize(amount: string, size: string): string {
	return /\p{L}/u.test(amount) ? `${amount} à ${size}` : `${amount}x ${size}`;
}

function formatAmount(groups: Record<string, string | undefined>): string {
	const { about, from, to, unit, size, sizeUnit } = groups;
	const number = to ? `${formatNumber(from!)}-${formatNumber(to)}` : formatNumber(from!);
	const amount = `${about ? 'ca. ' : ''}${formatUnit(number, unit)}`;
	return size ? withSize(amount, formatUnit(size, sizeUnit)) : amount;
}

function formatMultipack({ count, multi, pack }: Record<string, string | undefined>): string {
	const packs = `${multi}er${pack ? ` ${capitalize(pack.toLowerCase())}` : ''}`;
	const number = count ? formatNumber(count) : '1';
	return number === '1' ? packs : `${number}x ${packs}`;
}

function capitalize(name: string): string {
	return name.charAt(0).toLocaleUpperCase('de-DE') + name.slice(1);
}

function item(name: string, quantity: string | null): ParsedItem {
	return { name: capitalize(name.replace(/\s*[:–-]$/, '')), quantity };
}

/** The amount at the end, unless the number is part of the name. */
function trailingAmount(text: string): RegExpExecArray | null {
	const match = TRAILING.exec(text);
	if (!match) return null;
	const { name, from, unit, size } = match.groups!;
	if (NAMED_NUMBER.test(name)) return null;
	if (!unit && !size && Number(from.replace(',', '.')) > MAX_PLAIN_COUNT) return null;
	return match;
}

export function parseItemInput(raw: string): ParsedItem {
	const text = raw
		.replace(/\s+/g, ' ')
		.trim()
		.replace(BULLET, '')
		// "Hack (500g)", "eine halbe Gurke"
		.replace(/\s*\(([^()]*\d[^()]*)\)$/, ' $1')
		.replace(/^eine?n?\s+(?=halbe)/i, '');
	if (!text) return { name: '', quantity: null };

	const vague = VAGUE.exec(text)?.groups;
	if (vague) return item(vague.name, vague.amount.toLowerCase());

	const multipack = (LEADING_MULTIPACK.exec(text) ?? TRAILING_MULTIPACK.exec(text))?.groups;
	if (multipack) return item(multipack.name, formatMultipack(multipack));

	const leading = LEADING.exec(text)?.groups;
	if (leading) {
		const amount = formatAmount(leading);
		// "2 Cola 1,5l"
		const size = METRIC_UNITS.has(leading.unit?.toLowerCase() ?? '') || leading.size ? null : trailingAmount(leading.name)?.groups;
		if (size && !size.about && !size.to && !size.size && METRIC_UNITS.has(size.unit?.toLowerCase() ?? '')) {
			return item(size.name, withSize(amount, formatAmount(size)));
		}
		return item(leading.name, amount);
	}

	const trailing = trailingAmount(text)?.groups;
	if (trailing) return item(trailing.name, formatAmount(trailing));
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
