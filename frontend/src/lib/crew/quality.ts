import { t } from '@lingui/core/macro';
import { locale } from '../i18n/language';

/** How good a connection between two devices is, from what the browser counts. Without a surface. */

/** Counters at one moment, the browser only ever adds to them. */
export interface Reading {
	at: number;
	/** There and back, in milliseconds */
	ping: number | null;
	received: number;
	lost: number;
	/** Part of the own voice that did not arrive over there, 0 to 1 */
	lostOut: number | null;
	/** What the sound waits for so that it does not stutter: seconds in all, and for how many samples */
	waited: number;
	waitedFor: number;
	route: Route;
	/** How the way around is reached, null for a direct connection */
	relayBy: string | null;
}

/** Conversations only go over the `relay` of Cloudflare. Would a line ever say something else, everybody could see it. */
export type Route = 'local' | 'direct' | 'relay';

/** 3 is good, 1 can be heard. 0 stands for nothing measured yet. */
export type Level = 0 | 1 | 2 | 3;

export interface Quality {
	ping: number | null;
	lossIn: number;
	lossOut: number | null;
	/** Milliseconds the sound waits before it is played */
	buffer: number | null;
	route: Route;
	relayBy: string | null;
	level: Level;
}

interface Entry {
	id: string;
	type: string;
	[key: string]: unknown;
}

const number = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) ? value : null);

/** The pair of addresses that is in use. Browsers mark it in three different ways. */
function pairInUse(all: readonly Entry[]): Entry | undefined {
	const pairs = all.filter((e) => e.type === 'candidate-pair');
	const chosen = all.find((e) => e.type === 'transport' && e.selectedCandidatePairId)?.selectedCandidatePairId;
	return pairs.find((p) => p.id === chosen) ?? pairs.find((p) => p.selected) ?? pairs.find((p) => p.nominated && p.state === 'succeeded');
}

export function readingOf(stats: Iterable<Entry>, at: number): Reading | null {
	const all = [...stats];
	const pair = pairInUse(all);
	if (!pair) return null;
	const voice = all.find((e) => e.type === 'inbound-rtp' && e.kind === 'audio');
	const theirs = all.find((e) => e.type === 'remote-inbound-rtp' && e.kind === 'audio');
	const end = (id: unknown) => all.find((e) => e.id === id);
	const [here, there] = [end(pair.localCandidateId), end(pair.remoteCandidateId)];
	const types = [here?.candidateType, there?.candidateType];
	const seconds = number(pair.currentRoundTripTime) ?? number(theirs?.roundTripTime);
	return {
		at,
		ping: seconds === null ? null : seconds * 1000,
		received: number(voice?.packetsReceived) ?? 0,
		lost: Math.max(0, number(voice?.packetsLost) ?? 0),
		lostOut: number(theirs?.fractionLost),
		waited: number(voice?.jitterBufferDelay) ?? 0,
		waitedFor: number(voice?.jitterBufferEmittedCount) ?? 0,
		route: types.includes('relay') ? 'relay' : types.every((t) => t === 'host') ? 'local' : 'direct',
		relayBy: here?.candidateType === 'relay' && typeof here.relayProtocol === 'string' ? here.relayProtocol.toUpperCase() : null
	};
}

/**
 * Whether the camera goes out smaller than it has to. After a short hiccup, as they happen on the
 * way over Cloudflare, Chrome shrinks the picture and then takes its time to let it grow again,
 * although there has long been enough room.
 */
export function needlesslySmall(stats: Iterable<Entry>, mid: string, wanted: { maxBitrate: number; scaleResolutionDownBy: number }): boolean {
	const all = [...stats];
	const out = all.find((e) => e.type === 'outbound-rtp' && e.kind === 'video' && e.mid === mid);
	const taken = number(all.find((e) => e.id === out?.mediaSourceId)?.height);
	const sent = number(out?.frameHeight);
	const room = number(pairInUse(all)?.availableOutgoingBitrate);
	if (!out || out.active === false || !taken || !sent || !room) return false;
	return sent < (taken / wanted.scaleResolutionDownBy) * 0.8 && room > wanted.maxBitrate * 1.2;
}

/** What the browser grants a picture on this line, null if it does not say or sends none */
export function grantedTo(stats: Iterable<Entry>, mid: string): number | null {
	const out = [...stats].find((e) => e.type === 'outbound-rtp' && e.kind === 'video' && e.mid === mid);
	return !out || out.active === false ? null : number(out.targetBitrate);
}

/** Readings that count for roomOf: ten seconds */
export const ROOM_FOR = 6;

/** What a line can be trusted with. One dip is nothing yet, and after a bad stretch it has to be good for a while. */
export function roomOf(granted: readonly number[]): number {
	const last = granted.slice(-ROOM_FOR);
	if (last.length < 2) return last[0] ?? Infinity;
	return Math.min(...last.slice(1).map((rate, i) => Math.max(rate, last[i])));
}

/** What really goes out of a camera or a screen */
export interface Sent {
	width: number;
	height: number;
	frames: number;
}

/** Steps of five pictures: the number wavers all the time, and nobody needs to see that. */
export function sentOf(stats: Iterable<Entry>, mid: string): Sent | null {
	const out = [...stats].find((e) => e.type === 'outbound-rtp' && e.kind === 'video' && e.mid === mid);
	const [width, height, frames] = [out?.frameWidth, out?.frameHeight, out?.framesPerSecond].map(number);
	if (!out || out.active === false || !width || !height || !frames) return null;
	return { width, height, frames: Math.max(1, Math.round(frames / 5) * 5) };
}

/**
 * What can be heard: up to about 150 ms one way nobody notices a delay in a conversation
 * (ITU-T G.114), and the voice hides a loss of a few percent.
 */
function levelOf(ping: number | null, loss: number): Level {
	if (ping === null) return 0;
	if (ping > 300 || loss > 0.08) return 1;
	if (ping > 150 || loss > 0.03) return 2;
	return 3;
}

/** `before` lies a few seconds back: over a single moment a loss of one packet would look like a disaster. */
export function qualityBetween(before: Reading, now: Reading): Quality {
	const received = now.received - before.received;
	const lost = Math.max(0, now.lost - before.lost);
	const lossIn = received + lost > 0 ? lost / (received + lost) : 0;
	const played = now.waitedFor - before.waitedFor;
	return {
		ping: now.ping,
		lossIn,
		lossOut: now.lostOut,
		buffer: played > 0 ? ((now.waited - before.waited) / played) * 1000 : null,
		route: now.route,
		relayBy: now.relayBy,
		level: levelOf(now.ping, Math.max(lossIn, now.lostOut ?? 0))
	};
}

/** The weakest link counts: a conversation is as good as the one who is hardest to understand. */
export function worst<T extends { quality: Quality | null }>(people: readonly T[]): T | null {
	const measured = people.filter((p) => p.quality && p.quality.level > 0);
	return measured.reduce<T | null>((last, p) => (!last || p.quality!.level < last.quality!.level || (p.quality!.level === last.quality!.level && (p.quality!.ping ?? 0) > (last.quality!.ping ?? 0)) ? p : last), null);
}

export const pingLabel = (ping: number | null) => (ping === null ? '–' : ping < 1 ? t`unter 1 ms` : `${Math.round(ping)} ms`);

export const lossLabel = (loss: number | null) => (loss === null ? '–' : `${(loss * 100).toLocaleString(locale, { maximumFractionDigits: loss > 0 && loss < 0.1 ? 1 : 0 })} %`);

export function routeLabel({ route, relayBy }: Pick<Quality, 'route' | 'relayBy'>): string {
	if (route === 'local') return t`im selben Netz`;
	if (route === 'direct') return t`direkt`;
	return relayBy && relayBy !== 'UDP' ? t`über Cloudflare (${relayBy})` : t`über Cloudflare`;
}

export const LEVEL_WORDS: Record<Level, string> = { 0: t`wird gemessen`, 1: t`schlecht`, 2: t`mäßig`, 3: t`gut` };

/** Readings in a row that have to be bad before the page says so. One of them is a hiccup. */
const BAD_FOR = 4;

/** Who has been hard to understand for a while */
export function weakLinks<T extends { history: readonly Quality[] }>(people: readonly T[]): T[] {
	return people.filter(({ history }) => history.length >= BAD_FOR && history.slice(-BAD_FOR).every((q) => q.level === 1));
}

/** So long a leaner voice stays after the last bad stretch, otherwise it would go back and forth. */
const THIN_FOR = 15;

/** Whether so much of the own voice gets lost on the way to somebody that they notice. */
export function losesVoice(history: readonly Quality[]): boolean {
	let run = 0;
	return history.slice(-THIN_FOR - BAD_FOR).some((q) => {
		run = (q.lossOut ?? 0) > 0.08 ? run + 1 : 0;
		return run >= BAD_FOR;
	});
}
