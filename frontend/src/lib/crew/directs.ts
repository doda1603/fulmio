import type { CrewChannel, VoicePerson } from './types';

type Voices = Readonly<Record<string, readonly VoicePerson[]>>;

/** Conversations with one person for the list, the latest first. One just begun has no message yet and stands on top. */
export function directsOf(channels: readonly CrewChannel[], voices: Voices, openId: string | null): CrewChannel[] {
	const at = (channel: CrewChannel) => (channel.last_message_at ? Date.parse(channel.last_message_at) : Infinity);
	return channels
		.filter((c) => c.kind === 'direct' && (!c.closed || c.id === openId || !!voices[c.id]?.length))
		.sort((a, b) => (at(a) === at(b) ? 0 : at(b) - at(a)));
}

/** Who has written directly and waits to be read, the latest first: the faces in the bar of the servers. Beyond `most` they only count at the place for direct messages. */
export function writersOf(channels: readonly CrewChannel[], most: number): CrewChannel[] {
	return directsOf(channels, {}, null)
		.filter((c) => c.unread > 0 && c.notify !== 'none')
		.slice(0, most);
}

/** Who calls this account right now, and has nobody on the line yet. `call` names the one call, for not wanting it. */
export function callersOf(channels: readonly CrewChannel[], voices: Voices, me: string): { channel: CrewChannel; call: string }[] {
	return channels.flatMap((channel) => {
		const people = channel.kind === 'direct' ? (voices[channel.id] ?? []) : [];
		return people.length > 0 && people.every((p) => p.user_id !== me) ? [{ channel, call: people[0].id }] : [];
	});
}
