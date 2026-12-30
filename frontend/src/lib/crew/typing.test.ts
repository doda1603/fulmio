import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTyper, createTypists, typingLine, type Typist } from './typing';

const ben: Typist = { id: 'b', name: 'Ben' };
const mia: Typist = { id: 'm', name: 'Mia' };

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('sagen, dass man tippt', () => {
	function setup(connected = true) {
		const said: string[] = [];
		const typer = createTyper((frame) => {
			const { channel, on } = frame as { channel: string; on: boolean };
			if (connected) said.push(`${channel}${on ? '+' : '-'}`);
			return connected;
		});
		return { typer, said, online: (on: boolean) => (connected = on) };
	}

	it('sagt es beim ersten Zeichen und danach nur ab und zu', () => {
		const { typer, said } = setup();
		for (let i = 1; i <= 65; i++) {
			typer.wrote('a', 'x'.repeat(i));
			vi.advanceTimersByTime(100);
		}
		expect(said).toEqual(['a+', 'a+', 'a+']);
	});

	it('nimmt es zurück, wenn das Feld leer ist, aber nur einmal', () => {
		const { typer, said } = setup();
		typer.wrote('a', 'H');
		typer.wrote('a', '  ');
		typer.wrote('a', '');
		expect(said).toEqual(['a+', 'a-']);
	});

	it('sagt nach dem Senden nichts, die nächste Nachricht zählt neu', () => {
		const { typer, said } = setup();
		typer.wrote('a', 'Ja');
		vi.advanceTimersByTime(1200);
		typer.sent();
		typer.wrote('a', '');
		typer.wrote('a', 'U');
		expect(said).toEqual(['a+', 'a+']);
	});

	it('sagt dazu, wenn jemand spricht, und wechselt gleich', () => {
		const said: object[] = [];
		const typer = createTyper((frame) => said.push(frame) > 0);
		typer.wrote('a', 'Hm');
		vi.advanceTimersByTime(1000);
		for (let i = 0; i < 40; i++) {
			typer.speaks('a');
			vi.advanceTimersByTime(80);
		}
		typer.stop();
		expect(said).toEqual([
			{ t: 'typing', channel: 'a', on: true },
			{ t: 'typing', channel: 'a', on: true, voice: true },
			{ t: 'typing', channel: 'a', on: true, voice: true },
			{ t: 'typing', channel: 'a', on: false }
		]);
	});

	it('flackert nicht, wenn jemand immer wieder neu beginnt', () => {
		const { typer, said } = setup();
		for (let i = 0; i < 10; i++) typer.wrote('a', i % 2 ? '' : 'x');
		expect(said).toEqual(['a+', 'a-']);
	});

	it('beendet es im alten Kanal, wenn jemand wechselt', () => {
		const { typer, said } = setup();
		typer.wrote('a', 'x');
		vi.advanceTimersByTime(1500);
		typer.wrote('b', 'y');
		typer.stop();
		typer.stop();
		expect(said).toEqual(['a+', 'a-', 'b+', 'b-']);
	});

	it('beginnt neu, wenn die Verbindung wieder da ist', () => {
		const { typer, said, online } = setup(false);
		typer.wrote('a', 'x');
		online(true);
		vi.advanceTimersByTime(1000);
		typer.wrote('a', 'xy');
		expect(said).toEqual(['a+']);
	});
});

describe('wer gerade tippt', () => {
	function setup() {
		const seen: string[] = [];
		const typists = createTypists((all) => seen.push(Object.entries(all).map(([channel, people]) => `${channel}:${people.map((p) => p.name).join('+')}`).join(' ')));
		return { typists, seen };
	}

	it('meldet nur, wenn jemand dazukommt oder aufhört', () => {
		const { typists, seen } = setup();
		typists.writes('a', ben);
		typists.writes('a', ben);
		typists.writes('a', mia);
		typists.writes('b', ben);
		typists.done('a', 'b');
		typists.done('a', 'b');
		typists.done('a', 'm');
		expect(seen).toEqual(['a:Ben', 'a:Ben+Mia', 'a:Ben+Mia b:Ben', 'b:Ben a:Mia', 'b:Ben']);
	});

	it('vergisst jemanden, von dem nichts mehr kommt', () => {
		const { typists, seen } = setup();
		typists.writes('a', ben);
		vi.advanceTimersByTime(6000);
		typists.writes('a', ben);
		vi.advanceTimersByTime(6900);
		expect(seen).toEqual(['a:Ben']);
		vi.advanceTimersByTime(200);
		expect(seen).toEqual(['a:Ben', '']);
	});

	it('räumt alles weg und meldet sich danach nicht mehr', () => {
		const { typists, seen } = setup();
		typists.clear();
		expect(seen).toEqual([]);
		typists.writes('a', ben);
		typists.clear();
		vi.runAllTimers();
		expect(seen).toEqual(['a:Ben', '']);
	});
});

it('nennt höchstens zwei Namen', () => {
	expect(typingLine([])).toBe('');
	expect(typingLine([ben])).toBe('Ben tippt…');
	expect(typingLine([ben, mia])).toBe('Ben und Mia tippen…');
	expect(typingLine([ben, mia, { id: 'c', name: 'Cem' }])).toBe('3 Leute tippen…');
});

describe('wer gerade spricht', () => {
	const says = (...people: Typist[]) => typingLine(people);
	const speaking = (who: Typist): Typist => ({ ...who, voice: true });

	it('unterscheidet Tippen und Aufnehmen', () => {
		expect(says(speaking(ben))).toBe('Ben nimmt auf…');
		expect(says(speaking(ben), speaking(mia))).toBe('Ben und Mia nehmen auf…');
		expect(says(ben, speaking(mia))).toBe('Mia nimmt auf, Ben tippt…');
		expect(says(ben, speaking(mia), { id: 'e', name: 'Eva' })).toBe('3 Leute antworten gerade…');
	});

	it('merkt, wenn jemand vom Tippen zum Sprechen wechselt', () => {
		const seen: (readonly Typist[])[] = [];
		const typists = createTypists((all) => seen.push(all.a ?? []));
		typists.writes('a', ben);
		typists.writes('a', mia);
		typists.writes('a', speaking(ben));
		typists.writes('a', speaking(ben));
		expect(seen.map((people) => people.map((p) => `${p.name}${p.voice ? '!' : ''}`).join(' '))).toEqual(['Ben', 'Ben Mia', 'Ben! Mia']);
	});
});
