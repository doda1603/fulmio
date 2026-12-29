/** Text of a message: a small part of Markdown, links and mentions. No HTML ever comes out of it. */

export type Span =
	| { t: 'text' | 'code' | 'mention'; text: string }
	| { t: 'link'; text: string; href: string }
	| { t: 'bold' | 'italic' | 'strike'; spans: Span[] };

export interface ListItem {
	/** What stands in front: a dot, or the number as it was written */
	mark: string;
	depth: number;
	spans: Span[];
}

export type Block =
	| { t: 'text' | 'quote'; lines: Span[][] }
	| { t: 'code'; text: string }
	| { t: 'list'; items: ListItem[] }
	| { t: 'heading'; spans: Span[] }
	| { t: 'rule' };

const TOKEN =
	/`([^`\n]+)`|\[([^\]\n]{1,300})\]\((https?:\/\/[^\s<>()]+(?:\([^\s<>()]*\)[^\s<>()]*)*)\)|(https?:\/\/[^\s<>]+)|\*\*(?=\S)([^\n]+?)(?<=\S)\*\*|~~(?=\S)([^\n]+?)(?<=\S)~~|(?<![\p{L}\p{N}*])\*(?=[^\s*])([^*\n]+?)(?<=\S)\*(?![\p{L}\p{N}*])|(?<![\p{L}\p{N}_])_(?=[^\s_])([^_\n]+?)(?<=\S)_(?![\p{L}\p{N}_])|(?<![\p{L}\p{N}_.-])(@[\p{L}\p{N}_]+)/gu;

/** A full stop or bracket behind an address belongs to the sentence, not to the link. */
function trimUrl(url: string): string {
	let end = url.length;
	for (;;) {
		const last = url[end - 1];
		if (/[.,;:!?'"»“”’*_~]/.test(last)) end--;
		else if (last === ')' && !url.slice(0, end - 1).includes('(')) end--;
		else return url.slice(0, end);
	}
}

const shortUrl = (url: string) => url.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '');

/** Characters nobody sees. With one inside, an address does not look like one to the check below. */
const INVISIBLE = /[\u00AD\u200B\u200C\u200E\u200F\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFEFF]/g;

function hostOf(url: string): string | null {
	try {
		return new URL(url).hostname.replace(/^www\./, '');
	} catch {
		return null;
	}
}

/**
 * A label that looks like an address but leads somewhere else is not shown. If it only contains one, the real
 * address stands behind it.
 */
function honestLabel(label: string, target: string, host: string): string {
	const plain = label.replace(/[*_`~]/g, '').replace(INVISIBLE, '').trim();
	const claimed = [...plain.replace(/\u200D/g, '').matchAll(/(?:[\p{L}\p{N}_-]+\.)+\p{L}{2,}/giu)].map(([name]) => name.toLowerCase().replace(/^www\./, ''));
	if (!plain) return shortUrl(target);
	if (claimed.every((name) => name === host)) return plain;
	return /^(?:https?:\/\/)?[^\s/?#]+(?:[/?#]\S*)?$/i.test(plain) ? shortUrl(target) : `${plain} (${host})`;
}

export function parseLine(line: string): Span[] {
	const spans: Span[] = [];
	const text = (part: string) => {
		if (!part) return;
		const last = spans.at(-1);
		if (last?.t === 'text') last.text += part;
		else spans.push({ t: 'text', text: part });
	};
	let at = 0;
	for (const match of line.matchAll(TOKEN)) {
		if (match.index < at) continue;
		text(line.slice(at, match.index));
		at = match.index + match[0].length;
		const [, code, label, target, url, bold, strike, star, underscore, mention] = match;
		if (code !== undefined) spans.push({ t: 'code', text: code });
		else if (target !== undefined) {
			// Something like https://% is no address. It must not throw: one message would take the page from everybody
			const host = hostOf(target);
			if (host) spans.push({ t: 'link', href: target, text: honestLabel(label, target, host) });
			else text(match[0]);
		}
		else if (url !== undefined) {
			const href = trimUrl(url);
			spans.push({ t: 'link', href, text: shortUrl(href) });
			at = match.index + href.length;
		} else if (bold !== undefined) spans.push({ t: 'bold', spans: parseLine(bold) });
		else if (strike !== undefined) spans.push({ t: 'strike', spans: parseLine(strike) });
		else if (mention !== undefined) spans.push({ t: 'mention', text: mention });
		else spans.push({ t: 'italic', spans: parseLine(star ?? underscore) });
	}
	text(line.slice(at));
	return spans;
}

/** `writing`: more is to come, code without an end is already shown as code. */
export function parseBody(body: string, writing = false): Block[] {
	const blocks: Block[] = [];
	const lines = body.split('\n');
	/** Room around lists and headings comes from their style, not from empty lines */
	function block(next: Block) {
		const last = blocks.at(-1);
		if (last?.t === 'text') {
			while (last.lines.length > 0 && last.lines.at(-1)!.length === 0) last.lines.pop();
			if (last.lines.length === 0) blocks.pop();
		}
		blocks.push(next);
	}
	for (let i = 0; i < lines.length; i++) {
		const line = lines[i];
		if (/^\s*```/.test(line)) {
			const end = lines.findIndex((other, n) => n > i && /^\s*```\s*$/.test(other));
			// Without an end it is not code, somebody just likes backticks
			if (end > i || writing) {
				const stop = end > i ? end : lines.length;
				block({ t: 'code', text: lines.slice(i + 1, stop).join('\n') });
				i = stop;
				continue;
			}
		}
		const last = blocks.at(-1);
		const heading = /^#{1,6}\s+(.+?)\s*#*$/.exec(line);
		const item = /^(\s*)(?:([-*•])|(\d{1,4})[.)])\s+(\S.*)$/.exec(line);
		if (heading) block({ t: 'heading', spans: parseLine(heading[1]) });
		else if (/^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/.test(line)) block({ t: 'rule' });
		else if (item) {
			const entry: ListItem = { mark: item[3] ? `${item[3]}.` : '•', depth: Math.min(3, Math.floor(item[1].replace(/\t/g, '  ').length / 2)), spans: parseLine(item[4]) };
			if (last?.t === 'list') last.items.push(entry);
			else block({ t: 'list', items: [entry] });
		} else if (line.trim() === '' && last && last.t !== 'text' && last.t !== 'quote') {
			// An empty line between two points keeps the list together
			continue;
		} else {
			const quoted = /^>\s?/.test(line);
			const kind = quoted ? 'quote' : 'text';
			const spans = parseLine(quoted ? line.replace(/^>\s?/, '') : line);
			if (last?.t === kind) last.lines.push(spans);
			else blocks.push({ t: kind, lines: [spans] });
		}
	}
	return blocks;
}

const EMOJI_ONLY = /^(?:(?:\p{Extended_Pictographic}(?:[\p{Emoji_Modifier}\u{FE0F}]|\u{200D}\p{Extended_Pictographic})*|\p{Regional_Indicator}{2})\s*){1,6}$/u;

/** A few emojis alone are drawn large. */
export function isEmojiOnly(body: string): boolean {
	return body.length < 60 && EMOJI_ONLY.test(body);
}

/** Whether a message names somebody, with the same rules as the server (CrewMentioned). */
export function mentionsName(body: string, username: string): boolean {
	if (!username) return false;
	const name = username.replace(/[^\p{L}\p{N}_]/gu, '\\$&');
	return new RegExp(`(?<![\\p{L}\\p{N}_.-])@${name}(?![\\p{L}\\p{N}_])(?![.-]+[\\p{L}\\p{N}_])`, 'iu').test(body);
}

/** The @word the cursor stands in while typing, for the suggestions. */
export function mentionAt(text: string, cursor: number): { from: number; query: string } | null {
	const match = /(?<![\p{L}\p{N}_.-])@([\p{L}\p{N}_]*)$/u.exec(text.slice(0, cursor));
	return match ? { from: match.index, query: match[1].toLowerCase() } : null;
}
