import { t } from '@lingui/core/macro';
import { problemOf } from '$lib/crew/api';
import { replyOf } from '$lib/crew/log';
import { recordingIn } from '$lib/crew/player';
import { leads, memberCount } from '$lib/crew/servers';
import type { CrewView } from '$lib/crew/session';
import { momentLabel } from '$lib/crew/time';
import { REACTIONS, type CrewChannel, type CrewMessage, type CrewServer } from '$lib/crew/types';
import { useCrew } from './context';
import { nameOf } from './Face';
import { Act, ActLine, Actions } from './Menu';
import { channelTitle } from './parts';

interface MessageProps {
	message: CrewMessage;
	canModerate: boolean;
	operator: boolean;
	/** From between two people */
	direct: boolean;
	onClose: () => void;
}

/** Everything that can be done with a message: a right click, "Mehr" or a long press. */
export function MessageActions({ message, canModerate, operator, direct, onClose }: MessageProps) {
	const { session, me, blocked, reply, edit, open, complain } = useCrew();
	const mine = message.author_id === me.id;
	const recording = recordingIn(message);
	const person = !mine && message.author_kind === 'user' && !!message.author_name;
	/** Also what an agent says */
	const reportable = !mine && message.author_kind !== 'system' && !message.lock;
	const then = (action: () => void) => () => {
		onClose();
		action();
	};
	return (
		<Actions title={nameOf(message.author_name)} description={momentLabel(message.created_at)}>
			<div className="cw-reacts" hidden={!!message.lock}>
				{Object.entries(REACTIONS).map(([key, { emoji, name }]) => (
					<button
						key={key}
						type="button"
						className="cw-react"
						aria-label={name}
						data-tip={name}
						aria-pressed={message.reactions.some((r) => r.key === key && r.user_id === me.id)}
						onClick={then(() => void session.react(message, key).catch((error) => complain(problemOf(error))))}
					>
						{emoji}
					</button>
				))}
			</div>
			{!message.lock && (
				<Act icon="arrow-bend-up-left" onClick={then(() => reply(replyOf(message)))}>
					{t`Antworten`}
				</Act>
			)}
			{mine && message.body && !message.readable && (
				<Act icon="pencil-simple" onClick={then(() => edit(message))}>
					{t`Bearbeiten`}
				</Act>
			)}
			{message.body && (
				<Act icon="copy" onClick={then(() => void navigator.clipboard.writeText(message.body).catch(() => complain(t`Der Text ließ sich nicht kopieren.`)))}>
					{t`Text kopieren`}
				</Act>
			)}
			{recording && (
				<Act icon="download-simple" onClick={() => open({ kind: 'file', channelId: message.channel_id, file: recording, sent: message.created_at })}>
					{t`Sprachnachricht sichern`}
				</Act>
			)}
			{(reportable || mine || canModerate || operator) && <ActLine />}
			{reportable && (
				<Act icon="flag" onClick={() => open({ kind: 'report', subject: { kind: 'message', message, direct } })}>
					{t({ message: 'Melden', context: 'to the operator' })}
				</Act>
			)}
			{person && !blocked.has(message.author_id) && (
				<Act icon="prohibit" onClick={() => open({ kind: 'block', user: { id: message.author_id, name: message.author_name } })}>
					{t`${message.author_name} blockieren`}
				</Act>
			)}
			{person && blocked.has(message.author_id) && (
				<Act icon="prohibit" onClick={() => open({ kind: 'blocked' })}>
					{t`Blockierung aufheben …`}
				</Act>
			)}
			{(mine || canModerate || operator) && (
				<Act icon="trash" danger onClick={() => open({ kind: 'delete-message', message, operator: !mine && !canModerate })}>
					{mine || canModerate ? t`Löschen` : t`Als Betreiber löschen`}
				</Act>
			)}
		</Actions>
	);
}

/** Somebody from the list of members or from a message. */
export function PersonActions({ person, channel, onClose }: { person: { id: string; name: string }; channel: CrewChannel | undefined; onClose: () => void }) {
	const { me, blocked, open, writeTo, mention, complain } = useCrew();
	const others = person.id !== me.id;
	const server = channel?.kind === 'direct' ? undefined : channel;
	return (
		<Actions title={person.name} description={server ? t`Auf ${server.server_name}` : undefined}>
			{others && server && (
				<Act
					icon="chat-circle-dots"
					onClick={() => {
						onClose();
						void writeTo(person.name).catch((error: Error) => complain(error.message));
					}}
				>
					{t`Direktnachricht`}
				</Act>
			)}
			{server && (
				<Act
					icon="at"
					onClick={() => {
						onClose();
						mention(person.name);
					}}
				>
					{t`Erwähnen`}
				</Act>
			)}
			{others && <ActLine />}
			{others && server?.manages && !server.is_public && (
				<Act icon="user-minus" onClick={() => open({ kind: 'remove-member', channel: server, user: person })}>
					{t`Aus dem Kanal nehmen`}
				</Act>
			)}
			{others && (
				<Act icon="flag" onClick={() => open({ kind: 'report', subject: { kind: 'person', person } })}>
					{t({ message: 'Melden', context: 'to the operator' })}
				</Act>
			)}
			{others && (
				<Act icon="prohibit" danger={!blocked.has(person.id)} onClick={() => open(blocked.has(person.id) ? { kind: 'blocked' } : { kind: 'block', user: person })}>
					{blocked.has(person.id) ? t`Blockierung aufheben …` : t`Blockieren`}
				</Act>
			)}
		</Actions>
	);
}

/** A channel in the list */
export function ChannelActions({ channel, onClose }: { channel: CrewChannel; onClose: () => void }) {
	const { session, open } = useCrew();
	return (
		<Actions title={channelTitle(channel)} description={channel.server_name || undefined}>
			<Act
				icon="check"
				disabled={channel.unread === 0}
				onClick={() => {
					onClose();
					session.readAll([channel.id]);
				}}
			>
				{t`Als gelesen markieren`}
			</Act>
			<ActLine />
			<Act icon={channel.notify === 'none' ? 'bell-slash' : 'bell'} onClick={() => open({ kind: 'notify', channel })}>
				{t`Benachrichtigungen`}
			</Act>
			<Act icon="sliders-horizontal" onClick={() => open({ kind: 'details', channel })}>
				{channel.manages ? t`Einstellungen` : t`Details`}
			</Act>
		</Actions>
	);
}

/** A server in the bar at the left */
export function ServerActions({ server, view, onClose }: { server: CrewServer; view: CrewView; onClose: () => void }) {
	const { session, open, showAi } = useCrew();
	const fresh = view.channels.filter((c) => c.server_id === server.id && c.unread > 0).map((c) => c.id);
	return (
		<Actions title={server.name} description={memberCount(server.member_count)}>
			<Act
				icon="check"
				disabled={fresh.length === 0}
				onClick={() => {
					onClose();
					session.readAll(fresh);
				}}
			>
				{t`Alles als gelesen markieren`}
			</Act>
			<ActLine />
			{leads(server.role) && (
				<Act icon="user-plus" onClick={() => open({ kind: 'server-invite', server })}>
					{t`Leute einladen`}
				</Act>
			)}
			<Act icon="users-three" onClick={() => open({ kind: 'server-members', server })}>
				{t`Mitglieder und Rollen`}
			</Act>
			<Act icon="bell" onClick={() => open({ kind: 'server-notify', server })}>
				{t`Benachrichtigungen`}
			</Act>
			{server.role === 'owner' && (
				<Act icon="robot" onClick={() => showAi(server.id)}>
					{t`KI auf diesem Server`}
				</Act>
			)}
			<Act icon="sliders-horizontal" onClick={() => open({ kind: 'server', server })}>
				{t`Mehr zum Server`}
			</Act>
		</Actions>
	);
}
