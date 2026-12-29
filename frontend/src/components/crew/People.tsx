import { plural, t } from '@lingui/core/macro';
import { memberCount } from '$lib/crew/servers';
import { leads } from '$lib/crew/servers';
import type { CrewView } from '$lib/crew/session';
import type { CrewChannel, CrewMember } from '$lib/crew/types';
import type { IconName } from '$lib/icons/glyphs';
import { Icon } from '../ui/Icon';
import { AiState } from './AiConsent';
import { useCrew } from './context';
import { AgentFace, Face, KiBadge, Name } from './Face';
import { menuAt } from './Menu';
import { RoleMark } from './ServerSheets';
import { useLongPress } from './useLongPress';

/** Something that belongs to the channel. `fresh` waits for a decision. */
function Shelf({ icon, label, count = 0, fresh = 0, onClick }: { icon: IconName; label: string; count?: number; fresh?: number; onClick: () => void }) {
	return (
		<button type="button" className="cw-item" onClick={onClick}>
			<Icon name={icon} className="h-4 w-4" />
			<span className="min-w-0 flex-1 truncate">{label}</span>
			{fresh > 0 ? (
				<span className="cw-count" data-hot="">
					{plural(fresh, { one: '# Vorschlag', other: '# Vorschläge' })}
				</span>
			) : (
				count > 0 && <span className="cw-count">{count}</span>
			)}
		</button>
	);
}

/** The whole row leads to what can be done with somebody. With a mouse the way to write to them is one click. */
function Member({ member, still, direct }: { member: CrewMember; still: boolean; direct: boolean }) {
	const { open, writeTo, complain } = useCrew();
	const person = { kind: 'person' as const, person: { id: member.user_id, name: member.username } };
	const { pressed, handlers } = useLongPress(() => open(person));
	const content = (
		<>
			<Face id={member.user_id} name={member.username} size={32} />
			<span className="min-w-0 flex-1 truncate">
				<Name id={member.user_id} name={member.username} />
			</span>
			<span className="cw-role">
				<RoleMark role={member.role} />
			</span>
		</>
	);
	if (still) return <li className="cw-member">{content}</li>;
	return (
		<li className="cw-member" data-pressed={pressed || undefined}>
			<button
				type="button"
				className="cw-member-main"
				{...handlers}
				onClick={(event) => open(person, menuAt(event))}
				onContextMenu={(event) => {
					handlers.onContextMenu(event);
					const at = menuAt(event);
					if (!at) return;
					event.preventDefault();
					open(person, at);
				}}
			>
				{content}
			</button>
			{!direct && (
				<button
					type="button"
					className="cw-icon cw-member-write"
					aria-label={t`Direktnachricht an ${member.username}`}
					data-tip={t`Direktnachricht`}
					onClick={() => void writeTo(member.username).catch((error: Error) => complain(error.message))}
				>
					<Icon name="chat-circle-dots" className="h-4 w-4" />
				</button>
			)}
		</li>
	);
}

/** Who is in the channel, people first, then the agents that belong to it. */
export function People({ view, channel }: { view: CrewView; channel: CrewChannel | undefined }) {
	const { me, open } = useCrew();
	const owner = !!channel?.manages;
	const server = view.servers.find((s) => s.id === channel?.server_id);
	const { notes } = view;
	return (
		<aside className="cw-pane cw-people" aria-label={t`Mitglieder`}>
			<div className="cw-head pl-4 pr-2">
				<h2 className="flex-1 font-semibold">{memberCount(view.members.length)}</h2>
				{server && channel?.is_public && leads(server.role) && (
					<button type="button" className="cw-icon" aria-label={t`Leute einladen`} data-tip={t`Leute einladen`} onClick={() => open({ kind: 'server-invite', server })}>
						<Icon name="user-plus" />
					</button>
				)}
				{server && owner && !channel.is_public && (
					<button type="button" className="cw-icon" aria-label={t`Dazuholen`} data-tip={t`Dazuholen`} onClick={() => open({ kind: 'add-people', server, channel })}>
						<Icon name="user-plus" />
					</button>
				)}
			</div>
			<div className="cw-scroll px-2 pb-4">
				<ul>
					{view.members.map((someone) => (
						<Member key={someone.user_id} member={someone} still={someone.user_id === me.id} direct={channel?.kind === 'direct'} />
					))}
				</ul>
				{channel && (
					<div className="pt-2">
						<Shelf icon="images" label={t`Bilder und Dateien`} onClick={() => open({ kind: 'files', channel })} />
					</div>
				)}
				{(owner || view.channelAgents.length > 0 || notes.memories > 0) && (
					<>
						<div className="flex min-h-11 items-center pl-2 pt-3">
							<h2 className="flex-1 font-semibold">{t`Agenten`}</h2>
							{owner && (
								<button type="button" className="cw-icon" aria-label={t`Agent einfügen`} data-tip={t`Agent einfügen`} onClick={() => open({ kind: 'add-agent', channel })}>
									<Icon name="plus" />
								</button>
							)}
						</div>
						{server?.ai_owner && <p className="cw-label px-2 pb-1 font-normal">{server.role === 'owner' ? t`Laufen über dein OpenRouter-Konto` : t`Laufen über das OpenRouter-Konto von ${server.ai_owner}`}</p>}
						{channel?.own_key === 'ask' && (
							<button type="button" className="cw-choice my-1 !px-2.5 !py-2" onClick={() => open({ kind: 'details', channel })}>
								<Icon name="warning-circle" className="mt-0.5 h-4 w-4" />
								<span className="text-sm">{owner && server?.role !== 'owner' ? t`Warten auf deine Zustimmung, weil der Kanal privat ist.` : t`Warten auf Zustimmung, weil der Kanal privat ist.`}</span>
							</button>
						)}
						{view.channelAgents.length > 0 && <AiState />}
						{view.channelAgents.length === 0 && <p className="cw-note px-2">{t`Noch keiner. Mit @ holst du einen für eine einzelne Frage dazu.`}</p>}
						<ul>
							{view.channelAgents.map((own) => {
								const agent = view.agents.find((a) => a.id === own.agent_id);
								if (!agent || !channel) return null;
								const free = !agent.persona_locked;
								const label = (free && own.persona_name) || agent.persona_name || agent.name;
								return (
									<li key={own.agent_id}>
										<button type="button" className="cw-item !h-auto !px-2 !py-1.5" onClick={() => open({ kind: 'agent', channel, agentId: agent.id })}>
											<AgentFace avatar={(free && own.persona_avatar) || agent.persona_avatar} size={32} />
											<span className="min-w-0 flex-1">
												<span className="flex items-center gap-1.5">
													<span className="truncate" style={{ color: 'var(--cw-ink)' }}>
														{label}
													</span>
													<KiBadge />
												</span>
												<span className="cw-label block truncate font-normal">{own.mode === 'listen' ? t`hört mit` : t`antwortet auf @${agent.name}`}</span>
											</span>
										</button>
									</li>
								);
							})}
						</ul>
						<div className="mt-1" hidden={!channel}>
							<Shelf icon="brain" label={t`Gedächtnis`} count={notes.memories} onClick={() => channel && open({ kind: 'memory', channel })} />
							<Shelf icon="toolbox" label={t`Skills`} count={notes.skills} fresh={owner ? notes.proposals : 0} onClick={() => channel && open({ kind: 'skills', channel })} />
							{owner && view.channelAgents.length > 0 && <Shelf icon="calendar-check" label={t`Aufträge`} onClick={() => open({ kind: 'jobs', channel })} />}
						</div>
					</>
				)}
			</div>
		</aside>
	);
}
