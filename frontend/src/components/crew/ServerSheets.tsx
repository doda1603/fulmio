import { t } from '@lingui/core/macro';
import { useActionState, useId, useState } from 'react';
import { crewApi } from '$lib/crew/api';
import { limitsText } from '$lib/crew/media';
import { LARGE_SERVER, leads, mayRemove, memberCount, ROLE_NAMES, serverInitials } from '$lib/crew/servers';
import type { CrewView } from '$lib/crew/session';
import { momentLabel } from '$lib/crew/time';
import type { CrewChannel, CrewInvitation, CrewServer, NotifyLevel, ServerMember, ServerRole, ServerRoster } from '$lib/crew/types';
import { linkOrigin } from '$lib/native/shell';
import { submitTo } from '$lib/react/submitTo';
import { useLoaded } from '$lib/react/useLoaded';
import { SheetBody, SheetFooter, SheetHeader } from '../ui/BottomSheet';
import { Icon } from '../ui/Icon';
import { LevelChoice, LEVELS } from './ChannelSheets';
import { useCrew } from './context';
import { Face, hueStyle, nameOf } from './Face';
import { attempt, press, Problem } from './parts';

/** Below the name of a server. In a sentence of its own, as the role comes with an article in other languages. */
const YOUR_ROLE = { owner: t`Du bist Besitzer`, mod: t`Du bist Moderator`, member: t`Du bist Mitglied` };

export function CreateServer({ onClose }: { onClose: () => void }) {
	const { session, show } = useCrew();
	const [name, setName] = useState('');
	const [problem, create, busy] = useActionState(
		() =>
			attempt(async () => {
				const { channel_id } = await session.run((api) => api.createServer(name));
				onClose();
				show(channel_id);
			}),
		null
	);
	return (
		<form className="flex min-h-0 flex-col" onSubmit={submitTo(create)}>
			<SheetHeader title={t`Server anlegen`} description={t`Ein Ort für deine Leute, mit eigenen Kanälen. Der erste ist gleich dabei.`} />
			<SheetBody>
				<label className="block">
					<span className="cw-label mb-1.5 block">{t`Wie soll er heißen?`}</span>
					<input className="cw-input" value={name} maxLength={60} required autoComplete="off" placeholder={t`Familie, Fußball, WG …`} onChange={(event) => setName(event.target.value)} />
				</label>
				<div className="mt-3">
					<Problem text={problem} />
				</div>
			</SheetBody>
			<SheetFooter>
				<button type="submit" className="cw-btn" data-kind="main" disabled={busy || !name.trim()}>
					{t`Anlegen`}
				</button>
			</SheetFooter>
		</form>
	);
}

/** Everything about a server, behind its name. */
export function ServerMenu({ server }: { server: CrewServer }) {
	const { open, showAi } = useCrew();
	return (
		<>
			<SheetHeader title={server.name} description={`${memberCount(server.member_count)} · ${YOUR_ROLE[server.role]}`} />
			<SheetBody>
				{server.role === 'owner' && <Rename server={server} />}
				{leads(server.role) && (
					<button type="button" className="cw-act" onClick={() => open({ kind: 'server-invite', server })}>
						<Icon name="user-plus" />
						{t`Leute einladen`}
					</button>
				)}
				<button type="button" className="cw-act" onClick={() => open({ kind: 'server-members', server })}>
					<Icon name="users-three" />
					{t`Mitglieder und Rollen`}
				</button>
				<button type="button" className="cw-act" onClick={() => open({ kind: 'server-notify', server })}>
					<Icon name="bell" />
					{t`Benachrichtigungen`}
				</button>
				{server.role === 'owner' && (
					<button type="button" className="cw-act" onClick={() => open({ kind: 'server-media', server })}>
						<Icon name="sliders-horizontal" />
						<span className="py-2 text-left">
							<span className="block">{t`Ton und Bild in Gesprächen`}</span>
							<span className="cw-label block font-normal">{limitsText(server.media)}</span>
						</span>
					</button>
				)}
				{server.role === 'owner' && (
					<button type="button" className="cw-act" onClick={() => open({ kind: 'server-filter', server })}>
						<Icon name="eye-slash" />
						<span className="py-2 text-left">
							<span className="block">{t`Filter`}</span>
							<span className="cw-label block font-normal">{server.strict ? t`Anstößige Texte sind nicht zugelassen` : t`Anstößige Texte werden verdeckt`}</span>
						</span>
					</button>
				)}
				{server.role === 'owner' && (
					<button type="button" className="cw-act" onClick={() => showAi(server.id)}>
						<Icon name="robot" />
						<span className="py-2 text-left">
							<span className="block">{t`KI auf diesem Server`}</span>
							<span className="cw-label block font-normal">{server.ai_owner ? t`Läuft über dein OpenRouter-Konto` : t`Vom Betreiber der App, oder mit eigenem Konto`}</span>
						</span>
					</button>
				)}
				<button type="button" className="cw-act" onClick={() => open({ kind: 'leave-server', server })}>
					<Icon name="sign-out" />
					{t`Server verlassen`}
				</button>
				{server.role === 'owner' && (
					<button type="button" className="cw-act" onClick={() => open({ kind: 'delete-server', server })}>
						<Icon name="trash" />
						{t`Server löschen`}
					</button>
				)}
				{server.ai_owner && server.role !== 'owner' && (
					<p className="cw-note px-3 pt-3">{t`Die Agenten hier laufen über das OpenRouter-Konto von ${server.ai_owner}. Dort lässt sich nachsehen, was sie gefragt werden und dafür lesen.`}</p>
				)}
			</SheetBody>
		</>
	);
}

function Rename({ server }: { server: CrewServer }) {
	const { session } = useCrew();
	const [name, setName] = useState(server.name);
	const [problem, save, busy] = useActionState(() => attempt(() => session.run((api) => api.renameServer(server.id, name))), null);
	return (
		<form className="mb-2 space-y-2 border-b pb-4" style={{ borderColor: 'var(--cw-line)' }} onSubmit={submitTo(save)}>
			<label className="block">
				<span className="cw-label mb-1.5 block">{t`Name`}</span>
				<span className="flex gap-2">
					<input className="cw-input min-w-0 flex-1" value={name} maxLength={60} required autoComplete="off" onChange={(event) => setName(event.target.value)} />
					<button type="submit" className="cw-btn" data-kind="plain" disabled={busy || !name.trim() || name.trim() === server.name}>
						{t`Speichern`}
					</button>
				</span>
			</label>
			<Problem text={problem} />
		</form>
	);
}

/** Loads anew after every change made here, and when somebody comes or goes. */
function useRoster(server: CrewServer) {
	const [round, setRound] = useState(0);
	const loaded = useLoaded(`${server.id}-${server.member_count}-${round}`, () => crewApi.serverRoster(server.id));
	return { ...loaded, again: () => setRound((n) => n + 1) };
}

export function ServerInvite({ server }: { server: CrewServer }) {
	const { data, error, again } = useRoster(server);
	return (
		<>
			<SheetHeader title={t`Leute einladen`} description={t`${server.name}. Wer dabei ist, ist in allen offenen Kanälen.`} />
			<SheetBody>
				<Problem text={error} />
				{data && (
					<div className="space-y-7">
						<InviteLink server={server} link={data.link} onChange={again} />
						<InviteByName server={server} invited={data.invited} onChange={again} />
					</div>
				)}
			</SheetBody>
		</>
	);
}

function InviteLink({ server, link, onChange }: { server: CrewServer; link: ServerRoster['link']; onChange: () => void }) {
	const { complain } = useCrew();
	const [copied, setCopied] = useState('');
	const [problem, change, busy] = useActionState(
		(_: string | null, on: boolean) =>
			attempt(async () => {
				await (on ? crewApi.createInvite(server.id) : crewApi.revokeInvite(server.id));
				onChange();
			}),
		null
	);
	const address = `${linkOrigin()}/crew/einladung/${link.code}`;

	async function hand() {
		if (navigator.share && matchMedia('(hover: none)').matches) {
			await navigator.share({ title: t`Einladung auf den Server ${server.name}`, url: address }).catch(() => {});
			return;
		}
		await navigator.clipboard.writeText(address).then(
			() => setCopied(address),
			() => complain(t`Der Link ließ sich nicht kopieren.`)
		);
	}

	return (
		<section className="space-y-2">
			<h3 className="font-semibold">{t`Mit einem Link`}</h3>
			{link.code ? (
				<>
					<p className="cw-note">{[t`Wer ihn hat und Crew nutzen darf, kann beitreten.`, link.expires_at && t`Er gilt bis ${momentLabel(link.expires_at)} Uhr.`].filter(Boolean).join(' ')}</p>
					<div className="flex gap-2">
						<input className="cw-input min-w-0 flex-1" readOnly value={address} aria-label={t`Einladungslink`} onFocus={(event) => event.target.select()} />
						<button type="button" className="cw-btn" data-kind="main" onClick={() => void hand()}>
							{copied === address ? t`Kopiert` : t`Teilen`}
						</button>
					</div>
					<div className="flex gap-2">
						<button type="button" className="cw-btn flex-1" data-kind="plain" disabled={busy} onClick={() => press(() => change(true))}>
							{t`Neuer Link`}
						</button>
						<button type="button" className="cw-btn flex-1" data-kind="plain" disabled={busy} onClick={() => press(() => change(false))}>
							{t`Abschalten`}
						</button>
					</div>
				</>
			) : (
				<>
					<p className="cw-note">{t`Er gilt sieben Tage für alle, die Crew nutzen dürfen. Du kannst ihn jederzeit abschalten.`}</p>
					<button type="button" className="cw-btn w-full" data-kind="plain" disabled={busy} onClick={() => press(() => change(true))}>
						<Icon name="link-simple" className="h-4 w-4" />
						{t`Link erzeugen`}
					</button>
				</>
			)}
			<Problem text={problem} />
		</section>
	);
}

function InviteByName({ server, invited, onChange }: { server: CrewServer; invited: ServerRoster['invited']; onChange: () => void }) {
	const field = useId();
	const [name, setName] = useState('');
	const [done, setDone] = useState<string | null>(null);
	const [problem, invite, busy] = useActionState(
		() =>
			attempt(async () => {
				setDone(null);
				const { username, fresh, member } = await crewApi.invite(server.id, name);
				setDone(member ? t`${username} ist schon dabei.` : fresh ? t`Die Einladung an ${username} ist unterwegs. Gibt es das Konto, muss es noch zustimmen.` : t`${username} hat die Einladung schon.`);
				setName('');
				onChange();
			}),
		null
	);
	const [backProblem, takeBack, busyBack] = useActionState(
		(_: string | null, user: string) =>
			attempt(async () => {
				await crewApi.uninvite(server.id, user);
				onChange();
			}),
		null
	);
	return (
		<section className="space-y-2">
			<h3 className="font-semibold">{t`Mit Benutzernamen`}</h3>
			<form className="space-y-2" onSubmit={submitTo(invite)}>
				<label className="cw-label block" htmlFor={field}>
					{t`Genauer Name. Dabei ist jemand erst nach dem Zustimmen.`}
				</label>
				<span className="flex gap-2">
					<input
						id={field}
						className="cw-input min-w-0 flex-1"
						value={name}
						autoCapitalize="none"
						autoComplete="off"
						autoCorrect="off"
						spellCheck={false}
						onChange={(event) => setName(event.target.value)}
					/>
					<button type="submit" className="cw-btn" data-kind="main" disabled={busy || !name.trim()}>
						{t`Einladen`}
					</button>
				</span>
			</form>
			<Problem text={problem ?? backProblem} />
			{done && (
				<p className="cw-note" role="status">
					{done}
				</p>
			)}
			{invited.length > 0 && (
				<>
					<p className="cw-label pt-2">{t`Noch ohne Antwort`}</p>
					<ul>
						{invited.map((person) => (
							<li key={person.user_id} className="flex min-h-11 items-center gap-2.5">
								<Face id={person.user_id} name={person.username} size={32} />
								<span className="min-w-0 flex-1 truncate">{person.username}</span>
								<button type="button" className="cw-icon" aria-label={t`Einladung an ${person.username} zurücknehmen`} data-tip={t`Zurücknehmen`} disabled={busyBack} onClick={() => press(() => takeBack(person.user_id))}>
									<Icon name="x" className="h-4 w-4" />
								</button>
							</li>
						))}
					</ul>
				</>
			)}
		</section>
	);
}

export function RoleMark({ role }: { role: ServerRole | '' }) {
	if (role === 'owner') return <Icon name="crown-simple" className="h-4 w-4" label={ROLE_NAMES.owner} />;
	return role === 'mod' ? <Icon name="shield-check" className="h-4 w-4" label={ROLE_NAMES.mod} /> : null;
}

export function ServerMembers({ server }: { server: CrewServer }) {
	const { me, open } = useCrew();
	const { data, error } = useRoster(server);
	return (
		<>
			<SheetHeader title={t`Mitglieder und Rollen`} description={server.name} />
			<SheetBody>
				<Problem text={error} />
				<ul>
					{data?.members.map((member) => (
						<li key={member.user_id}>
							<button type="button" className="cw-act" disabled={member.user_id === me.id} onClick={() => open({ kind: 'server-member', server, member })}>
								<Face id={member.user_id} name={member.username} size={32} />
								<span className="min-w-0 flex-1 truncate text-left">{member.user_id === me.id ? t`${member.username} (du)` : member.username}</span>
								<span className="cw-label flex items-center gap-1.5">
									<RoleMark role={member.role} />
									{ROLE_NAMES[member.role]}
								</span>
							</button>
						</li>
					))}
				</ul>
				<p className="cw-note pt-4">{t`Moderatoren laden Leute ein, legen Kanäle an und verwalten die, in denen sie sind. Rollen vergibt der Besitzer.`}</p>
			</SheetBody>
		</>
	);
}

/** What the account may do with somebody on the server. */
export function ServerMemberSheet({ server, member, onClose }: { server: CrewServer; member: ServerMember; onClose: () => void }) {
	const { session, blocked, open, writeTo } = useCrew();
	const [problem, run, busy] = useActionState((_: string | null, action: () => Promise<unknown>) => attempt(action), null);
	const setRole = (role: ServerRole) =>
		press(() =>
			run(async () => {
				await session.run((api) => api.setRole(server.id, member.user_id, role));
				open({ kind: 'server-members', server });
			})
		);
	return (
		<>
			<SheetHeader title={member.username} description={t`${ROLE_NAMES[member.role]} auf ${server.name}`} />
			<SheetBody>
				<button
					type="button"
					className="cw-act"
					disabled={busy}
					onClick={() =>
						press(() =>
							run(async () => {
								await writeTo(member.username);
								onClose();
							})
						)
					}
				>
					<Icon name="chat-circle-dots" />
					{t`Direktnachricht schreiben`}
				</button>
				{server.role === 'owner' && (
					<>
						<button type="button" className="cw-act" disabled={busy} onClick={() => setRole(member.role === 'mod' ? 'member' : 'mod')}>
							<Icon name="shield-check" />
							{member.role === 'mod' ? t`Nicht mehr Moderator` : t`Zum Moderator machen`}
						</button>
						<button type="button" className="cw-act" onClick={() => open({ kind: 'hand-over', server, member })}>
							<Icon name="crown-simple" />
							{t`Zum Besitzer machen`}
						</button>
					</>
				)}
				<button type="button" className="cw-act" onClick={() => open({ kind: 'report', subject: { kind: 'person', person: { id: member.user_id, name: member.username } } })}>
					<Icon name="flag" />
					{t({ message: 'Melden', context: 'to the operator' })}
				</button>
				<button type="button" className="cw-act" onClick={() => open(blocked.has(member.user_id) ? { kind: 'blocked' } : { kind: 'block', user: { id: member.user_id, name: member.username } })}>
					<Icon name="prohibit" />
					{blocked.has(member.user_id) ? t`Blockierung aufheben …` : t`Blockieren`}
				</button>
				{mayRemove(server.role, member.role) && (
					<button type="button" className="cw-act" onClick={() => open({ kind: 'kick', server, member })}>
						<Icon name="user-minus" />
						{t`Vom Server entfernen`}
					</button>
				)}
				<Problem text={problem} />
			</SheetBody>
		</>
	);
}

export function ServerNotify({ server, onClose }: { server: CrewServer; onClose: () => void }) {
	const { session } = useCrew();
	const [level, setLevel] = useState<NotifyLevel>(server.notify);
	const [problem, save, busy] = useActionState(
		() =>
			attempt(async () => {
				await session.run((api) => api.setServerNotify(server.id, level));
				onClose();
			}),
		null
	);
	return (
		<form className="flex min-h-0 flex-col" onSubmit={submitTo(save)}>
			<SheetHeader title={t`Benachrichtigungen`} description={t`Für alle Kanäle auf ${server.name}, auch für künftige. Einzelne stellst du oben im Kanal um.`} />
			<SheetBody>
				<LevelChoice levels={LEVELS} level={level} onChange={setLevel} />
				{server.member_count >= LARGE_SERVER && <p className="cw-note mt-3">{t`Wer auf einen Server ab ${LARGE_SERVER} Leuten kommt, hört zuerst nur von Erwähnungen.`}</p>}
				<div className="mt-3">
					<Problem text={problem} />
				</div>
			</SheetBody>
			<SheetFooter>
				<button type="submit" className="cw-btn" data-kind="main" disabled={busy}>
					{t`Speichern`}
				</button>
			</SheetFooter>
		</form>
	);
}

/** Brings people from the server into a private channel. */
export function AddPeople({ server, channel, view }: { server: CrewServer; channel: CrewChannel; view: CrewView }) {
	const { session, open } = useCrew();
	const { data, error } = useRoster(server);
	const inside = new Set(view.members.map((m) => m.user_id));
	const others = data?.members.filter((m) => !inside.has(m.user_id));
	const [problem, add, busy] = useActionState((_: string | null, user: string) => attempt(() => session.run((api) => api.addMember(channel.id, user))), null);
	return (
		<>
			<SheetHeader title={t`Dazuholen`} description={`${channel.name}. ${channel.history_hidden ? t`Neue lesen den Verlauf ab dem Tag, an dem der Kanal offen war.` : t`Neue lesen den ganzen bisherigen Verlauf.`}`} />
			<SheetBody>
				<Problem text={problem ?? error} />
				{others?.length === 0 && (
					<div className="space-y-3">
						<p className="cw-note">{t`Alle vom Server sind schon in diesem Kanal.`}</p>
						<button type="button" className="cw-btn w-full" data-kind="plain" onClick={() => open({ kind: 'server-invite', server })}>
							{t`Leute auf den Server einladen`}
						</button>
					</div>
				)}
				<ul>
					{others?.map((person) => (
						<li key={person.user_id}>
							<button type="button" className="cw-act" disabled={busy} onClick={() => press(() => add(person.user_id))}>
								<Face id={person.user_id} name={person.username} size={32} />
								<span className="min-w-0 flex-1 truncate text-left">{person.username}</span>
								<Icon name="plus" className="h-4 w-4" label={t`Dazuholen`} />
							</button>
						</li>
					))}
				</ul>
			</SheetBody>
		</>
	);
}

function ServerCard({ id, name, count }: { id: string; name: string; count: number }) {
	return (
		<span className="flex min-w-0 items-center gap-3">
			<span className="cw-server" style={hueStyle(id)} aria-hidden="true">
				{serverInitials(name)}
			</span>
			<span className="min-w-0">
				<span className="block truncate font-semibold">{name}</span>
				<span className="cw-label block font-normal">{memberCount(count)}</span>
			</span>
		</span>
	);
}

/** Servers somebody was asked into by name, on top of the messages. */
export function Invitations({ invitations }: { invitations: readonly CrewInvitation[] }) {
	return invitations.map((invitation) => <InvitationCard key={invitation.server_id} invitation={invitation} />);
}

function InvitationCard({ invitation: { server_id, name, by_name, member_count } }: { invitation: CrewInvitation }) {
	const { session, show } = useCrew();
	const [problem, answer, busy] = useActionState(
		(_: string | null, accept: boolean) =>
			attempt(async () => {
				const { channel_id } = await session.run((api) => api.answerInvitation(server_id, accept));
				if (accept && channel_id) show(channel_id);
			}),
		null
	);
	return (
		<section className="cw-invitation" aria-label={t`Einladung: ${name}`}>
			<p className="cw-label pb-2">{t`${nameOf(by_name)} lädt dich ein`}</p>
			<ServerCard id={server_id} name={name} count={member_count} />
			<div className="mt-3 flex gap-2">
				<button type="button" className="cw-btn flex-1 !px-2" data-kind="main" disabled={busy} onClick={() => press(() => answer(true))}>
					{t`Beitreten`}
				</button>
				<button type="button" className="cw-btn flex-1 !px-2" data-kind="plain" disabled={busy} onClick={() => press(() => answer(false))}>
					{t`Ablehnen`}
				</button>
			</div>
			<Problem text={problem} />
		</section>
	);
}

/** Somebody opened an invite link. */
export function AcceptInvite({ code, onDone }: { code: string; onDone: (channelId: string | null) => void }) {
	const { session } = useCrew();
	const { data, error } = useLoaded(code, () => crewApi.inviteInfo(code));
	const [problem, join, busy] = useActionState(() => attempt(async () => onDone((await session.run((api) => api.joinByInvite(code))).channel_id || null)), null);
	return (
		<form className="flex min-h-0 flex-col" onSubmit={submitTo(join)}>
			<SheetHeader title={error ? t`Dieser Link gilt nicht mehr` : t`Du bist eingeladen`} />
			<SheetBody>
				{error && <p className="cw-note">{t`${error}. Lass dir einen neuen geben.`}</p>}
				{data && (
					<>
						<ServerCard id={data.server_id} name={data.name} count={data.member_count} />
						<p className="cw-note mt-3">
							{data.member ? t`Du bist schon auf diesem Server.` : [data.by_name && t`Die Einladung kommt von ${data.by_name}.`, t`Du siehst danach alle offenen Kanäle, und die anderen sehen, dass du beitrittst.`].filter(Boolean).join(' ')}
						</p>
					</>
				)}
				<div className="mt-3">
					<Problem text={problem} />
				</div>
			</SheetBody>
			<SheetFooter>
				<button type="button" className="cw-btn" data-kind="plain" onClick={() => onDone(null)}>
					{error ? t`Schließen` : t`Später`}
				</button>
				{data && (
					<button type="submit" className="cw-btn" data-kind="main" disabled={busy}>
						{data.member ? t`Öffnen` : t`Beitreten`}
					</button>
				)}
			</SheetFooter>
		</form>
	);
}
