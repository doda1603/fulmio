import { t } from '@lingui/core/macro';
import { lastLine } from '$lib/crew/digest';
import type { CrewView } from '$lib/crew/session';
import { shortMoment } from '$lib/crew/time';
import type { CrewChannel } from '$lib/crew/types';
import { Icon } from '../ui/Icon';
import { RunningTime } from '../ui/RunningTime';
import { useCrew } from './context';
import { Face } from './Face';
import { useVeil } from './Filter';
import { channelTitle } from './parts';
import { useActions, useInSight } from './useEntry';

/** What goes on in a conversation right now, otherwise what was said last. */
function Preview({ channel, view }: { channel: CrewChannel; view: CrewView }) {
	const { me, blocked } = useCrew();
	const veil = useVeil();
	const line = view.lines[channel.id];
	const talking = view.voices[channel.id] ?? [];
	const writing = view.typing[channel.id];
	const since = view.since[channel.id];
	if (talking.length > 0) {
		const inside = talking.some((p) => p.user_id === me.id);
		return (
			<span className="cw-contact-line" data-live="">
				<Icon name="phone" className="mr-1 inline h-3.5 w-3.5 align-[-0.125rem]" />
				{!inside ? t`Ruft an` : talking.length > 1 ? t`Im Gespräch` : t`Klingelt`}
				{inside && since !== undefined && (
					<>
						{' · '}
						<RunningTime since={since} />
					</>
				)}
			</span>
		);
	}
	if (writing) {
		return (
			<span className="cw-contact-line" data-live="">
				{writing.some((p) => p.voice) ? t`nimmt auf…` : t`tippt…`}
			</span>
		);
	}
	if (channel.peer_id && blocked.has(channel.peer_id)) return <span className="cw-contact-line">{t`Blockiert`}</span>;
	if (!line) return <span className="cw-contact-line">{channel.last_message_at ? '\u00a0' : t`Noch keine Nachricht`}</span>;
	return (
		<span className="cw-contact-line">
			{line.lock && <Icon name="lock-simple" className="mr-1 inline h-3.5 w-3.5 align-[-0.125rem]" />}
			{line.call && <Icon name={line.call.answered ? 'phone' : 'phone-x'} className="mr-1 inline h-3.5 w-3.5 align-[-0.125rem]" />}
			{lastLine({ kind: 'direct', name: channel.name, last: { ...line, veiled: !!veil(line) } }, me.name)}
		</span>
	);
}

/** A conversation between two people: who it is, what was said last and when. */
function Chat({ channel, current, view }: { channel: CrewChannel; current: boolean; view: CrewView }) {
	const { show, open } = useCrew();
	const node = useInSight(current);
	const { pressed, handlers } = useActions((at) => open({ kind: 'channel-menu', channel }, at));
	const quiet = channel.notify === 'none';
	const unread = channel.unread > 0;
	return (
		<li>
			<button
				type="button"
				className="cw-contact"
				ref={node}
				aria-current={current ? 'page' : undefined}
				data-pressed={pressed || undefined}
				data-unread={(unread && !quiet) || undefined}
				{...handlers}
				onClick={() => show(channel.id)}
			>
				{channel.peer_id ? (
					<Face id={channel.peer_id} name={channel.name} size={46} />
				) : (
					<span className="cw-contact-gone">
						<Icon name="chat-circle-dots" className="h-6 w-6" />
					</span>
				)}
				<span className="min-w-0 flex-1">
					<span className="flex items-baseline gap-2">
						<span className="cw-contact-name">{channelTitle(channel)}</span>
						{channel.last_message_at && (
							<time className="cw-contact-time" dateTime={channel.last_message_at}>
								{shortMoment(channel.last_message_at)}
							</time>
						)}
					</span>
					<span className="flex min-h-5 items-center gap-1.5">
						<Preview channel={channel} view={view} />
						{quiet && <Icon name="bell-slash" className="cw-contact-quiet h-3.5 w-3.5" label={t`Stumm`} />}
						{unread && (
							<span className="cw-count" data-hot={!quiet || undefined} aria-label={t`${channel.unread} ungelesen`}>
								{channel.unread > 99 ? '99+' : channel.unread}
							</span>
						)}
					</span>
				</span>
			</button>
		</li>
	);
}

/** All conversations between two people, the latest first */
export function Chats({ chats, current, view }: { chats: readonly CrewChannel[]; current: string | null; view: CrewView }) {
	if (chats.length === 0) return null;
	return (
		<ul className="pb-3 pt-1" aria-label={t`Chats`}>
			{chats.map((channel) => (
				<Chat key={channel.id} channel={channel} current={channel.id === current} view={view} />
			))}
		</ul>
	);
}
