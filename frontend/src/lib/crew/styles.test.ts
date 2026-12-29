import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const css = readFileSync('src/components/crew/crew.css', 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

/** Selectors of all rules that hold everywhere, without those inside of @media */
function rules(text: string): string[] {
	const found: string[] = [];
	let depth = 0;
	let start = 0;
	for (let i = 0; i < text.length; i++) {
		if (text[i] === '{' && depth++ === 0) found.push(text.slice(start, i).trim().replace(/\s+/g, ' '));
		if (text[i] === '}' && --depth === 0) start = i + 1;
	}
	return found.filter((selector) => !selector.startsWith('@'));
}

describe('crew.css', () => {
	// The button for the connection was called .cw-line like the rows of the lists, and squeezed all of them into 44 px
	it('uses every name for one thing only', () => {
		const all = rules(css);
		expect(all.length).toBeGreaterThan(100);
		expect(all.filter((selector, i) => all.indexOf(selector) !== i)).toEqual([]);
	});
});
