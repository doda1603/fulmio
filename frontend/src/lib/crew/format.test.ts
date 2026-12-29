import { describe, expect, it } from 'vitest';
import { isEmojiOnly, mentionAt, mentionsName, parseBody, parseLine } from './format';

describe('Text einer Nachricht', () => {
	it('kennt fett, kursiv, durchgestrichen, Code und Erwähnungen', () => {
		expect(parseLine('**Achtung** @anna: `rm -rf` ist ~~gut~~ *schlecht*')).toEqual([
			{ t: 'bold', spans: [{ t: 'text', text: 'Achtung' }] }, { t: 'text', text: ' ' }, { t: 'mention', text: '@anna' }, { t: 'text', text: ': ' },
			{ t: 'code', text: 'rm -rf' }, { t: 'text', text: ' ist ' }, { t: 'strike', spans: [{ t: 'text', text: 'gut' }] }, { t: 'text', text: ' ' },
			{ t: 'italic', spans: [{ t: 'text', text: 'schlecht' }] }
		]);
	});

	it('lässt Rechnungen, Dateinamen und Mailadressen in Ruhe', () => {
		for (const text of ['2 * 3 * 4 = 24', 'mein_neuer_name.txt', '5*3*2', 'mail an ich@anna.de', '**', '* offen', 'a ** b ** c']) {
			expect(parseLine(text)).toEqual([{ t: 'text', text }]);
		}
	});

	it('nimmt Satzzeichen nicht in den Link auf', () => {
		expect(parseLine('Siehe (https://www.example.com/a_b_c).')).toEqual([
			{ t: 'text', text: 'Siehe (' }, { t: 'link', href: 'https://www.example.com/a_b_c', text: 'example.com/a_b_c' }, { t: 'text', text: ').' }
		]);
		expect(parseLine('https://de.wikipedia.org/wiki/Bank_(Geld)')[0]).toMatchObject({ href: 'https://de.wikipedia.org/wiki/Bank_(Geld)' });
		expect(parseLine('javascript:alert(1)')).toEqual([{ t: 'text', text: 'javascript:alert(1)' }]);
	});

	it('trennt Code und Zitate ab', () => {
		expect(parseBody('Schau:\n```js\nlet a = "**nein**";\n```\n> gesagt\ngetan')).toEqual([
			{ t: 'text', lines: [[{ t: 'text', text: 'Schau:' }]] }, { t: 'code', text: 'let a = "**nein**";' },
			{ t: 'quote', lines: [[{ t: 'text', text: 'gesagt' }]] }, { t: 'text', lines: [[{ t: 'text', text: 'getan' }]] }
		]);
		expect(parseBody('```\nohne Ende')).toEqual([{ t: 'text', lines: [[{ t: 'text', text: '```' }], [{ t: 'text', text: 'ohne Ende' }]] }]);
	});

	it('kennt Links mit Text, zeigt aber keine falschen Adressen', () => {
		expect(parseLine('Mehr [im Wiki](https://de.wikipedia.org/wiki/Bank_(Geld)), sonst nichts')).toEqual([
			{ t: 'text', text: 'Mehr ' }, { t: 'link', href: 'https://de.wikipedia.org/wiki/Bank_(Geld)', text: 'im Wiki' }, { t: 'text', text: ', sonst nichts' }
		]);
		expect(parseLine('[sparkasse.de](https://boese.example/login)')).toEqual([{ t: 'link', href: 'https://boese.example/login', text: 'boese.example/login' }]);
		expect(parseLine('[www.go.dev/doc](https://go.dev/doc)')).toEqual([{ t: 'link', href: 'https://go.dev/doc', text: 'www.go.dev/doc' }]);
		expect(parseLine('[klick](javascript:alert(1))')).toEqual([{ t: 'text', text: '[klick](javascript:alert(1))' }]);
		const shown = (line: string) => parseLine(line).map((span) => ('text' in span ? span.text : ''));
		expect(shown('[google.com – Login](https://boese.example/x)')).toEqual(['google.com – Login (boese.example)']);
		expect(shown('[goo\u200bgle.com](https://boese.example/x)')).toEqual(['boese.example/x']);
		expect(shown('[Anmelden bei https://google.com/](https://boese.example)')).toEqual(['Anmelden bei https://google.com/ (boese.example)']);
		expect(shown('[Doku auf go.dev](https://go.dev/doc)')).toEqual(['Doku auf go.dev']);
	});

	it('zeigt kaputte Adressen als Text, statt die Seite mitzureißen', () => {
		for (const line of ['[x](https://%)', '[x](https://[)', '[x](http://:)', '[x](https://exa%mple)']) expect(parseLine(line)).toEqual([{ t: 'text', text: line }]);
		for (const line of ['https://%', 'https://[', '- [x](https://%)', '## [x](https://%)', '> [x](https://%)']) expect(() => parseBody(line)).not.toThrow();
	});

	it('kennt Listen, Überschriften und Linien, wie Agenten sie schreiben', () => {
		const text = (value: string) => [{ t: 'text', text: value }];
		expect(parseBody('Plan:\n\n## Montag\n- Eins\n  - Darunter\n\n- Zwei\n\n3. Drei\n---\nEnde')).toEqual([
			{ t: 'text', lines: [text('Plan:')] }, { t: 'heading', spans: text('Montag') },
			{ t: 'list', items: [{ mark: '•', depth: 0, spans: text('Eins') }, { mark: '•', depth: 1, spans: text('Darunter') }, { mark: '•', depth: 0, spans: text('Zwei') }, { mark: '3.', depth: 0, spans: text('Drei') }] },
			{ t: 'rule' }, { t: 'text', lines: [text('Ende')] }
		]);
		// A date at the start of a line keeps its number
		expect(parseBody('5. Mai um acht')).toEqual([{ t: 'list', items: [{ mark: '5.', depth: 0, spans: text('Mai um acht') }] }]);
		expect(parseBody('#haus ist ein Kanal')).toEqual([{ t: 'text', lines: [text('#haus ist ein Kanal')] }]);
	});

	it('zeigt Code schon, während er geschrieben wird', () => {
		expect(parseBody('```js\nlet a', true)).toEqual([{ t: 'code', text: 'let a' }]);
	});

	it('erkennt einzelne Emojis', () => {
		for (const yes of ['🎉', '👍🏽', '❤️', '👨‍👩‍👧 🇩🇪', '😂😂😂']) expect(isEmojiOnly(yes), yes).toBe(true);
		for (const no of ['', '12', '🎉 los', '#', '😂😂😂😂😂😂😂']) expect(isEmojiOnly(no), no).toBe(false);
	});

	// The same cases as TestCrewMentioned in the backend
	it('erkennt Erwähnungen wie der Server', () => {
		for (const yes of ['@anna schau', 'Danke, @Anna.', '(@anna)', '@ANNA!']) expect(mentionsName(yes, 'Anna'), yes).toBe(true);
		for (const no of ['@annabell', 'kontakt@anna.de', 'anna', '@ anna']) expect(mentionsName(no, 'Anna'), no).toBe(false);
	});

	it('findet das Wort hinter dem @ beim Tippen', () => {
		expect(mentionAt('Hallo @An', 9)).toEqual({ from: 6, query: 'an' });
		expect(mentionAt('@', 1)).toEqual({ from: 0, query: '' });
		expect(mentionAt('ich@an', 6)).toBeNull();
		expect(mentionAt('@anna schau', 11)).toBeNull();
	});
});
