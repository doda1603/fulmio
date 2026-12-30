// @vitest-environment node
import { beforeAll, describe, expect, it } from 'vitest';
import { b64, unB64 } from '../crypto/keySlots';
import { newAccountKey } from '../account/secrets';
import { createIdentity, type OwnIdentity } from './identity';
import { cleanText, markOf, NotGenuine, openLetter, pairKeys, proofOf, sealLetter, type PairKeys, type Place } from './sealing';

const place: Place = { channel: 'c1', author: 'anna', name: 'm1' };

describe('verschlüsselte Texte', () => {
	let anna: OwnIdentity;
	let ben: OwnIdentity;
	let eva: OwnIdentity;
	let hers: PairKeys;
	let his: PairKeys;
	beforeAll(async () => {
		[anna, ben, eva] = await Promise.all(['anna', 'ben', 'eva'].map(async (user) => createIdentity(user, 1, await newAccountKey())));
		[hers, his] = await Promise.all([pairKeys('c1', anna, ben), pairKeys('c1', ben, anna)]);
	});
	const seal = (text: string, answers?: string) => sealLetter(hers, place, { by: 1, to: 1 }, { text, answers });

	it('liest nur der andere', async () => {
		const envelope = await seal('Hallo Ben 👋', 'm0');
		expect(await openLetter(his, place, envelope)).toMatchObject({ text: 'Hallo Ben 👋', answers: 'm0' });
		expect(await openLetter(hers, place, envelope)).toMatchObject({ text: 'Hallo Ben 👋' });
		const hers2 = await pairKeys('c1', eva, anna);
		await expect(openLetter(hers2, place, envelope)).rejects.toThrow();
		expect(JSON.stringify(envelope)).not.toContain('Hallo');
	});

	it('lässt sich nicht verschieben, umdatieren oder jemand anderem unterschieben', async () => {
		const envelope = await seal('Ja');
		const moves: Partial<Place>[] = [{ channel: 'c2' }, { author: 'ben' }, { name: 'm2' }];
		for (const move of moves) await expect(openLetter(his, { ...place, ...move }, envelope)).rejects.toThrow();
		for (const change of [{ by: 2 }, { to: 2 }, { proof: b64(new Uint8Array(32)) }, { iv: b64(new Uint8Array(12)) }]) await expect(openLetter(his, place, { ...envelope, ...change })).rejects.toThrow();
		const other = await pairKeys('c2', ben, anna);
		await expect(openLetter(other, place, envelope)).rejects.toThrow();
	});

	it('verrät die Länge nur grob, und derselbe Text sieht jedes Mal anders aus', async () => {
		const [yes, no, again] = await Promise.all([seal('Ja'), seal('Nein, auf keinen Fall'), seal('Ja')]);
		expect(yes.ct.length).toBe(no.ct.length);
		expect(yes.ct).not.toBe(again.ct);
	});

	it('nimmt nichts an, was sich nicht melden ließe', async () => {
		// Somebody builds an envelope whose proof is for a harmless text
		const key = b64(new Uint8Array(32).fill(7));
		const head = { v: 1 as const, by: 1, to: 1, proof: await proofOf(place, 'Hab dich lieb', key) };
		const iv = new Uint8Array(12);
		const wrap = async (content: unknown) => {
			const additionalData = new TextEncoder().encode(`fulmio crew message 1|c1|anna|m1|1|1|${head.proof}`);
			return { ...head, iv: b64(iv), ct: b64(new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData }, hers.texts, new TextEncoder().encode(JSON.stringify(content))))) };
		};
		expect((await openLetter(his, place, await wrap({ text: 'Hab dich lieb', key }))).text).toBe('Hab dich lieb');
		for (const content of [{ text: 'Ich finde dich', key }, { text: 'Hab dich lieb', key: b64(new Uint8Array(31)) }, { key }, { text: 5, key }]) await expect(openLetter(his, place, await wrap(content))).rejects.toThrow(NotGenuine);
	});

	it('belegt eine Meldung so, wie der Server es nachrechnet', async () => {
		// The same numbers are in crew_sealed_test.go
		const key = b64(Uint8Array.from({ length: 32 }, (_, i) => i));
		expect(await proofOf({ channel: 'kanal', author: 'anna', name: 'nachricht' }, 'Grüße 👋\nzweite Zeile', key)).toBe('SDaRfuiQnIpkjvhPbpVv3wNQA3FbWtThJX6ygdAtUoU=');
		expect(await proofOf({ channel: 'kanal', author: 'anna', name: 'nachricht' }, 'Grüße 👋\nzweite Zeile', key, '[{"id":"a","name":"Grüße.pdf"}]')).toBe('UfsaP34McqnIitj0D57wQsUFmFU2Snox+HcpqZxpkxg=');
	});

	it('trägt, was über die Anhänge gesagt wird, und belegt auch das', async () => {
		const files = '[{"id":"a"}]';
		const envelope = await sealLetter(hers, place, { by: 1, to: 1 }, { text: 'Schau mal', files });
		expect(envelope.v).toBe(2);
		expect(await openLetter(his, place, envelope)).toMatchObject({ text: 'Schau mal', files });
		// Passed off as one without
		await expect(openLetter(his, place, { ...envelope, v: 1 })).rejects.toThrow();
		await expect(openLetter(his, place, { ...(await seal('Ja')), v: 2 })).rejects.toThrow();
	});

	it('macht Reaktionen für den Server unlesbar', async () => {
		const mark = await markOf(hers, 'm1', 'anna', 'heart');
		expect(mark).toMatch(/^[0-9a-f]{16}$/);
		expect(await markOf(his, 'm1', 'anna', 'heart')).toBe(mark);
		const others = await Promise.all([markOf(his, 'm1', 'ben', 'heart'), markOf(his, 'm2', 'anna', 'heart'), markOf(his, 'm1', 'anna', 'thumb')]);
		expect(new Set([mark, ...others]).size).toBe(4);
	});

	it('säubert Texte wie der Server', async () => {
		expect(cleanText('  a\u0000b\tc\nd\u0007\u0085 ')).toBe('ab\tc\nd');
		expect(cleanText('kaputt \ud83d!')).toBe('kaputt \ufffd!');
		expect(cleanText('👋 bleibt')).toBe('👋 bleibt');
		const long = 'ä'.repeat(4000);
		expect((await openLetter(his, place, await seal(long))).text).toBe(long);
		expect(unB64((await seal('漢'.repeat(4000))).ct).length).toBeLessThan(16 << 10);
		await expect(openLetter(his, place, await seal('x'.repeat(4001)))).rejects.toThrow(NotGenuine);
	});
});
