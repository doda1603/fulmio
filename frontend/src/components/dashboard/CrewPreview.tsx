import { plural, t } from '@lingui/core/macro';
import type { CSSProperties } from 'react';
import { currentUser } from '$lib/authService';
import { crewApi } from '$lib/crew/api';
import { lastLine, sortTalks, talkLine, waitingLine, type CrewDigest, type DigestChat } from '$lib/crew/digest';
import { hueOf, initialsOf, nameOf } from '$lib/crew/hue';
import { hasCrewKeys } from '$lib/crew/identityStore';
import { shortMoment } from '$lib/crew/time';
import { locale } from '$lib/i18n/language';
import { useBeat } from '$lib/react/useBeat';
import { useLoaded } from '$lib/react/useLoaded';
import { useStore } from '$lib/react/useStore';
import { Icon } from '../ui/Icon';
import { PageLink } from '../ui/PageLink';
import { CountUp } from './CountUp';
import css from './CrewPreview.module.css';
import { EmptyHint } from './EmptyHint';
import { ACCENTS, caption, figure, pill, placeholder, unit } from './ui';
import { WidgetCard } from './WidgetCard';

/** A card about a chat is only worth something if it is up to date. */
const REFRESH_MS = 30_000;

/** What it takes to open an encrypted line is only loaded where there can be one. */
async function loadDigest(me: { id: string; name: string }): Promise<CrewDigest> {
	const digest = await crewApi.digest();
	if (!digest.chats.some((chat) => chat.last?.sealed) && !(await hasCrewKeys(me.id))) return digest;
	return (await import('$lib/crew/digestLetters')).openLines(digest, me);
}

/**
 * What is new in Crew, and who is talking. The card asks for it itself instead of taking it
 * from the dashboard: what others write must not end up in the caches of the device.
 */
export function CrewPreview() {
	const user = useStore(currentUser);
	const beat = useBeat(REFRESH_MS);
	const me = user?.id ?? '';
	const { data, pending } = useLoaded(`digest-${beat}-${me}`, () => loadDigest({ id: me, name: user?.username ?? '' }));

	return (
		<WidgetCard href="/crew" title="Crew" module="crew" accent="ember" linksInside badge={data && data.mentions > 0 && <Mentions count={data.mentions} />}>
			{data ? (
				data.member > 0 || waitingLine(data) ? (
					<Digest digest={data} myId={me} myName={user?.username ?? ''} />
				) : (
					<EmptyHint text={t`Du bist noch auf keinem Server. Leg einen für deine Leute an oder lass dich einladen.`} action={t`Crew öffnen`} accent="ember" />
				)
			) : pending ? (
				<>
					<div className={`${placeholder} h-8 w-32`} />
					<div className={`${placeholder} mt-3 h-9 w-full`} />
					<div className={`${placeholder} mt-2 h-9 w-full`} />
				</>
			) : (
				<p className={`${caption} m-0`}>{t`Crew ist gerade nicht erreichbar.`}</p>
			)}
		</WidgetCard>
	);
}

function Mentions({ count }: { count: number }) {
	return (
		<span className={`${pill} ${ACCENTS.ember.tint}`}>
			<Icon name="at" className="h-3.5 w-3.5" />
			{plural(count, { one: '# Erwähnung', other: '# Erwähnungen' })}
		</span>
	);
}

function Digest({ digest, myId, myName }: { digest: CrewDigest; myId: string; myName: string }) {
	const { unread, busy, chats, talks } = digest;
	const waiting = waitingLine(digest);
	return (
		<>
			{unread > 0 ? (
				<p className="m-0 flex items-baseline gap-1.5">
					<span className={figure}>
						<CountUp value={unread} format={(n) => Math.round(n).toLocaleString(locale)} />
					</span>
					<span className={`${unit} min-w-0 truncate`}>{busy > 1 ? t`ungelesen in ${busy} Chats` : t`ungelesen`}</span>
				</p>
			) : (
				<p className={css.done}>
					<span className={css.tick} aria-hidden="true">
						<Icon name="check" className="h-3.5 w-3.5" />
					</span>
					{t`Alles gelesen`}
				</p>
			)}

			{waiting && (
				<PageLink href="/crew?einladungen=1" className={css.invitation}>
					<Icon name="envelope-simple" className="h-4 w-4" />
					<span className="min-w-0 truncate">{waiting}</span>
				</PageLink>
			)}

			{sortTalks(talks, myId)
				.slice(0, 2)
				.map((talk) => (
					<PageLink key={talk.id} href={`/crew?c=${talk.id}`} className={css.talk}>
						<Icon name={talk.kind === 'direct' ? 'phone' : 'speaker-high'} className="h-4 w-4" />
						<span className="min-w-0 truncate">{talkLine(talk, myId)}</span>
					</PageLink>
				))}

			{chats.length > 0 ? (
				<ul className={css.chats}>
					{chats.map((chat) => (
						<Chat key={chat.id} chat={chat} myName={myName} />
					))}
				</ul>
			) : (
				<p className={`${caption} m-0 mt-2`}>{t`In deinen Kanälen hat noch niemand etwas geschrieben.`}</p>
			)}
		</>
	);
}

function Chat({ chat, myName }: { chat: DigestChat; myName: string }) {
	const { id, kind, name, server_name, is_public, peer_id, unread, mentions, muted, last_message_at } = chat;
	const fresh = unread > 0 && !muted;
	return (
		<li>
			<PageLink href={`/crew?c=${id}`} className={css.chat} data-fresh={fresh || undefined}>
				{kind === 'direct' ? (
					<span className={css.face} style={{ '--h': hueOf(peer_id ?? '') } as CSSProperties} aria-hidden="true">
						{initialsOf(name)}
					</span>
				) : (
					<span className={css.mark}>
						<Icon name={kind === 'voice' ? 'speaker-high' : is_public ? 'hash' : 'lock-simple'} className="h-4 w-4" label={is_public ? t`Offen` : t`Privat`} />
					</span>
				)}
				<span className="min-w-0 flex-1">
					<span className={css.name}>
						{kind === 'direct' ? nameOf(name) : name}
						{server_name && <span className={css.server}>{` · ${server_name}`}</span>}
					</span>
					<span className={css.line}>{lastLine(chat, myName)}</span>
				</span>
				<span className={css.side}>
					{last_message_at && <time dateTime={last_message_at}>{shortMoment(last_message_at)}</time>}
					{muted ? (
						<Icon name="bell-slash" className="h-3.5 w-3.5" label={t`Stumm`} />
					) : (
						fresh && (
							<span className={css.count} aria-label={mentions > 0 ? t`${unread} ungelesen, du wirst erwähnt` : t`${unread} ungelesen`}>
								{mentions > 0 && '@ '}
								{unread > 99 ? '99+' : unread}
							</span>
						)
					)}
				</span>
			</PageLink>
		</li>
	);
}
