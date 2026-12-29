import { describe, expect, it } from 'vitest';
import { grantedTo, losesVoice, lossLabel, needlesslySmall, pingLabel, qualityBetween, readingOf, roomOf, routeLabel, sentOf, weakLinks, worst, type Level, type Quality, type Reading } from './quality';

type Entry = { id: string; type: string; [key: string]: unknown };
const stats = (part: { pair?: object; here?: object; there?: object; voice?: object; theirs?: object; transport?: object } = {}): Entry[] => [
	{ id: 'alt', type: 'candidate-pair', state: 'failed', nominated: false, currentRoundTripTime: 9, localCandidateId: 'x', remoteCandidateId: 'y' },
	{ id: 'p', type: 'candidate-pair', state: 'succeeded', nominated: true, currentRoundTripTime: 0.024, localCandidateId: 'l', remoteCandidateId: 'r', ...part.pair },
	{ id: 'l', type: 'local-candidate', candidateType: 'srflx', ...part.here },
	{ id: 'r', type: 'remote-candidate', candidateType: 'srflx', ...part.there },
	{ id: 'v', type: 'inbound-rtp', kind: 'video', packetsReceived: 9999, packetsLost: 500 },
	{ id: 'a', type: 'inbound-rtp', kind: 'audio', packetsReceived: 1000, packetsLost: 10, jitterBufferDelay: 40, jitterBufferEmittedCount: 1000, ...part.voice },
	{ id: 'o', type: 'remote-inbound-rtp', kind: 'audio', fractionLost: 0.02, roundTripTime: 0.03, ...part.theirs },
	...(part.transport ? [{ id: 't', type: 'transport', ...part.transport }] : [])
];
const reading = (part: Partial<Reading> = {}): Reading => ({ at: 0, ping: 24, received: 1000, lost: 0, lostOut: 0, waited: 40, waitedFor: 1000, route: 'direct', relayBy: null, ...part });
const quality = (level: Level, ping: number | null = 20): Quality => ({ ping, lossIn: 0, lossOut: 0, buffer: 40, route: 'direct', relayBy: null, level });

describe('Güte einer Verbindung', () => {
	it('liest die Adressen, die wirklich benutzt werden, und nur den Ton', () => {
		expect(readingOf(stats(), 5)).toMatchObject({ at: 5, ping: 24, received: 1000, lost: 10, lostOut: 0.02, route: 'direct', relayBy: null });
		// Safari and Firefox mark the pair differently
		expect(readingOf(stats({ pair: { nominated: false }, transport: { selectedCandidatePairId: 'p' } }), 0)?.ping).toBe(24);
		expect(readingOf(stats({ pair: { nominated: false, selected: true } }), 0)?.ping).toBe(24);
		expect(readingOf([], 0)).toBeNull();
	});

	it('nimmt den Ping aus dem Ton, wenn die Leitung selbst keinen kennt', () => {
		expect(readingOf(stats({ pair: { currentRoundTripTime: undefined } }), 0)?.ping).toBe(30);
	});

	it('erkennt den Weg, auch wenn nur der andere über Cloudflare geht', () => {
		expect(readingOf(stats({ here: { candidateType: 'relay', relayProtocol: 'tls' } }), 0)).toMatchObject({ route: 'relay', relayBy: 'TLS' });
		expect(readingOf(stats({ there: { candidateType: 'relay' } }), 0)).toMatchObject({ route: 'relay', relayBy: null });
		expect(readingOf(stats({ here: { candidateType: 'host' }, there: { candidateType: 'host' } }), 0)?.route).toBe('local');
		expect(routeLabel({ route: 'relay', relayBy: 'UDP' })).toBe('über Cloudflare');
		expect(routeLabel({ route: 'relay', relayBy: 'TLS' })).toBe('über Cloudflare (TLS)');
	});

	it('zählt Verlust und Puffer nur seit der letzten Messung', () => {
		const q = qualityBetween(reading({ received: 1000, lost: 50 }), reading({ received: 1090, lost: 60, waited: 45, waitedFor: 1100 }));
		expect(q.lossIn).toBeCloseTo(0.1);
		expect(q.buffer).toBeCloseTo(50);
		// A new connection begins to count at zero
		expect(qualityBetween(reading({ received: 1000, lost: 50 }), reading({ received: 1000, lost: 0 })).lossIn).toBe(0);
	});

	it('urteilt nach dem, was man hört', () => {
		const level = (ping: number | null, lost = 0, lostOut = 0) => qualityBetween(reading({ received: 0 }), reading({ ping, received: 100 - lost, lost, lostOut })).level;
		expect([level(24), level(149), level(200), level(400)]).toEqual([3, 3, 2, 1]);
		expect([level(24, 2), level(24, 5), level(24, 20)]).toEqual([3, 2, 1]);
		expect(level(24, 0, 0.2)).toBe(1);
		expect(level(null)).toBe(0);
	});

	it('nennt die schwächste Leitung, bei gleicher Güte die langsamste', () => {
		const people = [{ quality: null }, { quality: quality(3, 90) }, { quality: quality(3, 120) }, { quality: quality(2, 40) }, { quality: quality(0) }];
		expect(worst(people)).toBe(people[3]);
		expect(worst(people.slice(0, 3))).toBe(people[2]);
		expect(worst([{ quality: null }])).toBeNull();
	});

	it('warnt erst, wenn es eine Weile schlecht ist', () => {
		const line = (...levels: Level[]) => ({ history: levels.map((l) => quality(l)) });
		expect(weakLinks([line(1, 1, 1)])).toHaveLength(0);
		expect(weakLinks([line(3, 1, 1, 1, 1)])).toHaveLength(1);
		expect(weakLinks([line(1, 1, 1, 1, 2)])).toHaveLength(0);
	});

	it('merkt, wenn die Kamera ohne Grund klein bleibt', () => {
		const camera = (frameHeight: number, room: number, part: object = {}) => [
			...stats({ pair: { availableOutgoingBitrate: room } }),
			{ id: 's', type: 'media-source', kind: 'video', height: 720 },
			{ id: 'k', type: 'outbound-rtp', kind: 'video', mid: '1', mediaSourceId: 's', frameHeight, ...part }
		];
		const full = { maxBitrate: 1_500_000, scaleResolutionDownBy: 1 };
		expect(needlesslySmall(camera(180, 3_000_000), '1', full)).toBe(true);
		expect(needlesslySmall(camera(720, 3_000_000), '1', full)).toBe(false);
		// Then it is small for a reason
		expect(needlesslySmall(camera(180, 400_000), '1', full)).toBe(false);
		expect(needlesslySmall(camera(360, 3_000_000), '1', { maxBitrate: 650_000, scaleResolutionDownBy: 2 })).toBe(false);
		expect(needlesslySmall(camera(180, 3_000_000, { active: false }), '1', full)).toBe(false);
		// The shared screen is none of its business
		expect(needlesslySmall(camera(180, 3_000_000, { mid: '2' }), '1', full)).toBe(false);
	});

	it('traut einer Leitung nur zu, was sie eine Weile hält', () => {
		expect(roomOf([])).toBe(Infinity);
		expect(roomOf([400])).toBe(400);
		// A single dip is nothing yet
		expect(roomOf([3500, 3500, 900, 3500])).toBe(3500);
		expect(roomOf([3500, 900, 800])).toBe(900);
		expect(roomOf([900, 800, 3500, 3500, 3500, 3500])).toBe(900);
		expect(roomOf([900, 800, 3500, 3500, 3500, 3500, 3500])).toBe(3500);
		const out = { id: 'k', type: 'outbound-rtp', kind: 'video', mid: '1', targetBitrate: 5 };
		expect([grantedTo([out], '1'), grantedTo([out], '2'), grantedTo([{ ...out, active: false }], '1'), grantedTo([{ ...out, targetBitrate: undefined }], '1')]).toEqual([5, null, null, null]);
	});

	it('sagt, wie groß ein Bild wirklich hinausgeht', () => {
		const out = (part: object = {}) => [{ id: 'k', type: 'outbound-rtp', kind: 'video', mid: '1', frameWidth: 1280, frameHeight: 720, framesPerSecond: 28, ...part }];
		expect(sentOf(out(), '1')).toEqual({ width: 1280, height: 720, frames: 30 });
		expect(sentOf(out({ framesPerSecond: 1 }), '1')?.frames).toBe(1);
		for (const none of [out({ active: false }), out({ framesPerSecond: undefined }), out({ mid: '2' }), []]) expect(sentOf(none, '1')).toBeNull();
	});

	it('merkt, wenn die eigene Stimme längere Zeit nicht ankommt', () => {
		const line = (...lost: (number | null)[]) => lost.map((lossOut) => ({ ...quality(3), lossOut }));
		expect(losesVoice(line(0.2, 0.2, 0.2))).toBe(false);
		expect(losesVoice(line(0.2, 0.2, 0, 0.2, 0.2, null))).toBe(false);
		expect(losesVoice(line(0, 0.1, 0.1, 0.1, 0.1, 0, 0))).toBe(true);
		// Half a minute later it may try again
		expect(losesVoice([...line(0.1, 0.1, 0.1, 0.1), ...line(...Array<number>(19).fill(0))])).toBe(false);
	});

	it('schreibt Zahlen lesbar', () => {
		expect([0.3, 24.4, null].map(pingLabel)).toEqual(['unter 1 ms', '24 ms', '–']);
		expect([0, 0.004, 0.25, null].map(lossLabel)).toEqual(['0 %', '0,4 %', '25 %', '–']);
	});
});
