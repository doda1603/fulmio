/**
 * The filter of Crew on this device, for texts the server cannot read. The rules are those of the
 * server (backend models/crew_filter.go), and both are checked with the same examples. The words come
 * from the server too, see loadWords in words.ts.
 */

export interface WordList {
	/** Entries that come with the app, `-` in front leaves a word alone */
	list: readonly string[];
	/** What the superadmin has added, and what the filter is to leave alone */
	add: readonly string[];
	allow: readonly string[];
}

interface Phrase {
	words: string[];
	/** Only if the sentence ends there. "Ich bring dich um acht nach Hause" is kind. */
	last: boolean;
}

interface Token {
	/** Ways to read it, the plain one first */
	forms: string[];
	start: number;
	end: number;
	/** Something other than a space follows, or nothing at all */
	last: boolean;
}

/** Letters that look like others */
/* eslint-disable lingui/no-unlocalized-strings -- single letters, nothing to read */
const LETTERS: Readonly<Record<string, string>> = {
	...Object.fromEntries(
		Object.entries({ a: 'äàáâãåаα', o: 'öòóôõøоο', u: 'üùúûυ', ss: 'ß', e: 'èéêëеε', i: 'ìíîïıіι', c: 'çс', n: 'ñ', s: 'şѕ', g: 'ğ', y: 'ýу', p: 'р', x: 'х', k: 'кκ', h: 'н', t: 'т' }).flatMap(([to, from]) => [...from].map((letter) => [letter, to]))
	)
};
/* eslint-enable lingui/no-unlocalized-strings */
/** What stands for a letter in l33t */
const DIGITS: Readonly<Record<string, string>> = { '0': 'o', '1': 'i', '3': 'e', '4': 'a', '5': 's', '7': 't', '@': 'a', $: 's', '!': 'i', '€': 'e' };

const isLetter = (c: string) => /^\p{L}/u.test(c);
const isInside = (c: string) => /^[\p{L}\p{Nd}]/u.test(c);
/** Marks above letters, and what stands between letters without being seen */
const isUnseen = (c: string) => /^[\p{Mn}\p{Cf}]/u.test(c);

const fold = (text: string) => [...text].map((c) => LETTERS[c] ?? (isUnseen(c) ? '' : c)).join('');

const strip = (text: string) => text.replace(/^[* ]+|[* ]+$/g, '');

/** An entry with ä both as a and as ae */
function spellings(entry: string): string[] {
	const small = entry.toLowerCase();
	const short = fold(small);
	const long = fold(small.replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue'));
	return short === long ? [short] : [short, long];
}

/** Shortens letters that stand three times or more in a row. German knows two, so fewer say nothing. */
const squeeze = (word: string, keep: number) => word.replace(/(.)\1{2,}/gsu, (_, letter: string) => letter.repeat(keep));

function formsOf(word: string): string[] {
	const plain = fold(word.toLowerCase());
	const forms = new Set([plain]);
	const add = (form: string) => form && forms.add(form);
	if (/\p{L}/u.test(plain) && [...plain].some((c) => DIGITS[c])) {
		const leet = (text: string) => [...text].map((c) => DIGITS[c] ?? c).join('');
		add(leet(plain));
		// A number behind a name is only a number
		add(leet(plain.replace(/^\p{Nd}+|\p{Nd}+$/gu, '')));
	}
	for (const form of [...forms]) {
		const once = squeeze(form, 1);
		if (once === form) continue;
		add(once);
		add(squeeze(form, 2));
	}
	return [...forms];
}

function tokensOf(text: string): Token[] {
	const tokens: Token[] = [];
	let start = -1;
	let before = '';
	const finish = (end: number) => {
		if (start >= 0) tokens.push({ forms: formsOf(text.slice(start, end)), start, end, last: false });
		start = -1;
	};
	let i = 0;
	for (const c of text) {
		const at = i;
		i += c.length;
		if (isUnseen(c)) continue;
		// h!tler, but not "Halt!"
		const inside = isInside(c) || (start >= 0 && !!DIGITS[c] && isLetter(before) && isLetter(text.slice(i, i + 2)));
		if (inside && start < 0) start = at;
		else if (!inside) {
			finish(at);
			if (tokens.length > 0 && !/^\p{White_Space}/u.test(c)) tokens.at(-1)!.last = true;
		}
		before = c;
	}
	finish(text.length);
	if (tokens.length > 0) tokens.at(-1)!.last = true;
	return tokens;
}

/** Finds the first part of a text the filter knows, as it was written, or nothing. */
export function createFilter({ list, add, allow }: WordList): (text: string) => string {
	const whole = new Set<string>();
	const starts: string[] = [];
	const parts: string[] = [];
	const phrases: Phrase[] = [];
	const free = new Set<string>();

	const leave = (entry: string) => {
		for (const form of spellings(strip(entry))) free.add(form);
	};
	const take = (entry: string) => {
		const fields = entry.split(/\s+/).filter(Boolean);
		const last = fields.length > 1 && fields.at(-1) === '$';
		if (last) fields.pop();
		for (const spelled of spellings(fields.join(' '))) {
			const words = spelled.split(' ').filter(Boolean);
			const bare = strip(spelled);
			if (!bare) continue;
			if (words.length > 1) phrases.push({ words, last });
			else if (spelled.startsWith('*')) parts.push(bare);
			else if (spelled.endsWith('*')) starts.push(bare);
			else whole.add(bare);
		}
	};
	for (const line of list) {
		if (line.startsWith('-')) leave(line.slice(1));
		else take(line);
	}
	add.forEach(take);
	allow.forEach(leave);

	const has = (forms: string[]) =>
		!forms.some((form) => free.has(form)) && forms.some((form) => whole.has(form) || starts.some((s) => form.startsWith(s)) || parts.some((p) => form.includes(p)));
	const says = ({ words, last }: Phrase, tokens: Token[], from: number) =>
		from + words.length <= tokens.length &&
		(!last || tokens[from + words.length - 1].last) &&
		words.every((word, i) => {
			const open = word.endsWith('*');
			const start = open ? word.slice(0, -1) : word;
			return tokens[from + i].forms.some((form) => form === start || (open && form.startsWith(start)));
		});

	return (text) => {
		const tokens = tokensOf(text);
		for (let i = 0; i < tokens.length; i++) {
			if (has(tokens[i].forms)) return text.slice(tokens[i].start, tokens[i].end);
			const phrase = phrases.find((p) => says(p, tokens, i));
			if (phrase) return text.slice(tokens[i].start, tokens[i + phrase.words.length - 1].end);
			// s p e l l e d out
			let end = i;
			while (end < tokens.length && [...tokens[end].forms[0]].length === 1) end++;
			if (end - i < 4) continue;
			const word = tokens.slice(i, end).map((token) => token.forms.at(-1)).join('');
			if (has(formsOf(word))) return text.slice(tokens[i].start, tokens[end - 1].end);
			i = end - 1;
		}
		return '';
	};
}
