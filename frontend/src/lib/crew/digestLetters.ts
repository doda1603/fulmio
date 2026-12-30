import type { CrewDigest, DigestChat } from './digest';
import { kindsOf, readEnclosures } from './enclosures';
import { identityStore } from './identityStore';
import { openLetter, pairKeys } from './sealing';
import type { CrewReply } from './types';
import { loadFilter } from './words';

/**
 * Opens the last lines of encrypted conversations for the card on the dashboard. Only with what
 * this device has already: the card asks nobody for keys. Loaded once there is something to open.
 */
async function openLine({ id, peer_id }: DigestChat, last: CrewReply, me: string, hides: boolean): Promise<CrewReply> {
	const { sealed, author_id: author = '', client_id: name = '' } = last;
	const peer = author === me ? (peer_id ?? '') : author;
	const [own, pin] = await Promise.all([identityStore.own(me), identityStore.pin(me, peer)]);
	const [mine, theirs] = author === me ? [sealed!.by, sealed!.to] : [sealed!.to, sealed!.by];
	const ours = own.find((o) => o.version === mine);
	const key = pin?.keys.find((k) => k.version === theirs);
	if (!ours || !key) return { ...last, body: '', lock: 'device' };
	const { text, files } = await openLetter(await pairKeys(id, ours, { ...key, user: peer }), { channel: id, author, name }, sealed!);
	return { ...last, ...(files && kindsOf(readEnclosures(files))), body: text.replace(/\s+/g, ' ').slice(0, 160), veiled: hides && (await loadFilter())(text) !== '' };
}

export async function openLines(digest: CrewDigest, me: string): Promise<CrewDigest> {
	const chats = await Promise.all(
		digest.chats.map(async (chat) => {
			const { last } = chat;
			if (!last?.sealed) return chat;
			return { ...chat, last: await openLine(chat, last, me, digest.filter ?? true).catch((): CrewReply => ({ ...last, body: '', lock: 'broken' })) };
		})
	);
	return { ...digest, chats };
}
