import type { CrewDigest } from './digest';
import { kindsOf, readEnclosures } from './enclosures';
import { identityStore, type IdentityStore } from './identityStore';
import { openLetter, pairKeys } from './sealing';
import type { CrewChannel, CrewReply } from './types';
import { loadFilter } from './words';

/** Finds what the filter knows in a text. Its words are only loaded once there is a text. */
type Filter = () => Promise<(text: string) => string>;

/**
 * Opens the last line of an encrypted conversation, for a list. Only with what this device has
 * already, it asks nobody for keys. Fails if it is not what the author has sent.
 */
export async function openLine(store: Pick<IdentityStore, 'own' | 'bond' | 'pin'>, { id, peer_id, name: title }: Pick<CrewChannel, 'id' | 'name' | 'peer_id'>, given: CrewReply, { id: me, name: myName }: Me, filter: Filter): Promise<CrewReply> {
	const { sealed, author_id: author = '', client_id: name = '' } = given;
	const last = { ...given, author_name: author === me ? myName : title };
	// The server writes about calls itself. Nothing else it says goes with it.
	if (given.call && !sealed) return { id: given.id, author_id: author, author_name: last.author_name, body: '', has_images: false, call: given.call };
	const bond = await store.bond(me, id);
	// Readable, where only encrypted text should come: that is not for a place that cannot say so
	if (!sealed) return bond?.first && last.id > bond.first ? { ...last, body: '', lock: 'broken' } : last;
	const peer = author === me ? (bond?.peer || (peer_id ?? '')) : author;
	const [own, pin] = await Promise.all([store.own(me), store.pin(me, peer)]);
	const [mine, theirs] = author === me ? [sealed.by, sealed.to] : [sealed.to, sealed.by];
	const ours = own.find((o) => o.version === mine);
	const key = pin?.keys.find((k) => k.version === theirs);
	if (!ours || !key) return { ...last, body: '', lock: 'device' };
	const { text, files } = await openLetter(await pairKeys(id, ours, { ...key, user: peer }), { channel: id, author, name }, sealed);
	return { ...last, ...(files && kindsOf(readEnclosures(files))), body: text.replace(/\s+/g, ' ').slice(0, 160), veiled: (await filter())(text) !== '' };
}

interface Me {
	id: string;
	name: string;
}

/** For the card on the dashboard. Loaded once there is something to open. */
export async function openLines(digest: CrewDigest, me: Me): Promise<CrewDigest> {
	const filter = async () => ((digest.filter ?? true) ? loadFilter() : () => '');
	const chats = await Promise.all(
		digest.chats.map(async (chat) => {
			const { last } = chat;
			if (!last || chat.kind !== 'direct') return chat;
			return { ...chat, last: await openLine(identityStore, chat, last, me, filter).catch((): CrewReply => ({ ...last, body: '', lock: 'broken' })) };
		})
	);
	return { ...digest, chats };
}
