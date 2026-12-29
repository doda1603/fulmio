import { t } from '@lingui/core/macro';
import { useActionState, useState } from 'react';
import { crewApi } from '$lib/crew/api';
import { agentsAt } from '$lib/crew/notes';
import { scheduleLabel, WEEKDAYS } from '$lib/crew/personas';
import type { CrewView } from '$lib/crew/session';
import { momentLabel } from '$lib/crew/time';
import type { AgentMode, ChannelAgent, CrewAgent, CrewChannel, CrewJob, Persona } from '$lib/crew/types';
import { submitTo } from '$lib/react/submitTo';
import { useLoaded } from '$lib/react/useLoaded';
import { Icon } from '../ui/Icon';
import { SheetBody, SheetFooter, SheetHeader } from '../ui/BottomSheet';
import { useAsked } from './AiConsent';
import { useCrew } from './context';
import { AgentFace } from './Face';
import { ModelField, ModelList } from './ModelCards';
import { attempt, channelTitle, press, Problem, Switch } from './parts';
import { PersonaFields } from './PersonaFields';

/** Stands wherever somebody lets an agent into a channel. */
const READS_NOTE = t`Damit ein Agent antworten kann, gehen die letzten Nachrichten des Kanals an OpenRouter und den Anbieter des Modells.`;

const MODES: { value: AgentMode; title: string; note: string }[] = [
	{ value: 'mention', title: t`Antwortet auf @`, note: t`Er schreibt nur, wenn ihn jemand ruft oder ihm antwortet.` },
	{ value: 'listen', title: t`Hört mit`, note: t`Er liest jedes Gespräch mit und meldet sich von selbst, wenn er helfen kann.` }
];

export function AddAgent({ view, channel }: { view: CrewView; channel: CrewChannel }) {
	const { me, open } = useCrew();
	const here = new Set(view.channelAgents.map((a) => a.agent_id));
	// Somebody else's agent cannot be taken into a channel
	const agents = agentsAt(view.agents, channel.server_id, view.serverAi);
	const rest = agents.filter((a) => !here.has(a.id) && (!a.owner_id || a.owner_id === me.id));
	const guests = view.serverAi[channel.server_id]?.guests ?? true;
	return (
		<>
			<SheetHeader title={t`Agent einfügen`} description={channelTitle(channel)} />
			<SheetBody>
				{rest.length === 0 && <p className="cw-note">{agents.length === 0 ? t`Es gibt noch keine Agenten.` : t`Alle Agenten sind schon hier.`}</p>}
				<ul>
					{rest.map((agent) => (
						<li key={agent.id}>
							<button type="button" className="cw-act" onClick={() => open({ kind: 'agent', channel, agentId: agent.id })}>
								<AgentFace avatar={agent.persona_avatar} />
								<span className="min-w-0 flex-1 py-2 text-left">
									<span className="block font-semibold">{agent.owner_id ? t`${agent.name} (deiner)` : agent.name}</span>
									<span className="cw-note block">{agent.internet && !/internet/i.test(agent.description) ? t`${agent.description} · mit Internet` : agent.description}</span>
								</span>
							</button>
						</li>
					))}
				</ul>
				{guests && view.agentsPerUser > 0 && !view.me?.superadmin && (
					<button type="button" className="cw-btn mt-3 w-full" data-kind="plain" onClick={() => open({ kind: 'own-agents' })}>
						<Icon name="robot" className="h-4 w-4" />
						{t`Eigene Agenten`}
					</button>
				)}
				<p className="cw-note mt-3">{t`Mit @ und dem Namen holst du jeden Agenten auch nur für eine Frage dazu. Er liest dann die letzten zwölf Nachrichten.`}</p>
			</SheetBody>
		</>
	);
}

export function AgentSetup({ view, channel, agentId, onClose }: { view: CrewView; channel: CrewChannel; agentId: string; onClose: () => void }) {
	const agent = view.agents.find((a) => a.id === agentId);
	const own = view.channelAgents.find((a) => a.agent_id === agentId);
	const { me } = useCrew();
	if (!agent) return <SheetHeader title={t`Diesen Agenten gibt es nicht mehr`} />;
	return channel.manages ? <AgentForm view={view} channel={channel} agent={agent} own={own} onClose={onClose} /> : <AgentInfo agent={agent} own={own} />;
}

function AgentInfo({ agent, own }: { agent: CrewAgent; own: ChannelAgent | undefined }) {
	return (
		<>
			<SheetHeader title={agent.name} description={agent.description} />
			<SheetBody>
				<div className="space-y-3">
					<p>{own?.mode === 'listen' ? t`Liest hier mit und meldet sich von selbst.` : t`Antwortet, wenn du @ und seinen Namen schreibst.`}</p>
					{agent.owner_name && <p>{t`Angelegt von ${agent.owner_name}.`}</p>}
					{agent.internet && <p>{t`Sucht bei Bedarf im Internet. Die Suchbegriffe gehen an einen Suchdienst.`}</p>}
					<p className="cw-note">{READS_NOTE}</p>
				</div>
			</SheetBody>
		</>
	);
}

function AgentForm({ view, channel, agent, own, onClose }: { view: CrewView; channel: CrewChannel; agent: CrewAgent; own: ChannelAgent | undefined; onClose: () => void }) {
	const { session, open } = useCrew();
	const [mode, setMode] = useState<AgentMode>(own?.mode ?? 'mention');
	const [model, setModel] = useState(own?.model_id ?? '');
	const [picking, setPicking] = useState(false);
	const voice = channel.kind === 'voice';
	// On a server with an account of its own, agents of members follow it like those without a model
	const ofServer = view.serverAi[channel.server_id];
	const models = ofServer ? ofServer.models : view.models;
	const given = models.find((m) => m.id === ((voice && agent.voice_model_id) || (agent.owner_id && ofServer ? '' : agent.model_id)));
	const usual = given ?? ofServer?.usual ?? undefined;
	const standard = {
		title: t`Wie eingestellt`,
		note: ofServer ? t`Was der Besitzer des Servers festgelegt hat.` : voice ? t`Was für diesen Agenten festgelegt ist, fürs Reden oft ein schnelleres.` : t`Was für diesen Agenten festgelegt ist.`,
		model: usual
	};
	const [persona, setPersona] = useState<Persona>({ text: own?.persona_text ?? '', name: own?.persona_name ?? '', avatar: own?.persona_avatar ?? '' });
	const [problem, save, busy] = useActionState(
		() =>
			attempt(async () => {
				await session.run((api) => api.putAgent(channel.id, agent.id, { mode, model_id: model, persona }));
				onClose();
			}),
		null
	);
	if (picking) {
		return <ModelList title={t`Modell für ${agent.name}`} models={models} value={model} standard={standard} start={voice ? 'quick' : 'value'} daily={ofServer ? undefined : view.dailyUsd} onChoose={setModel} onBack={() => setPicking(false)} />;
	}
	return (
		<form className="flex min-h-0 flex-col" onSubmit={submitTo(save)}>
			<SheetHeader title={agent.name} description={agent.description} />
			<SheetBody>
				<div className="space-y-5">
					<fieldset className="space-y-2">
						<legend className="cw-label mb-2">{t`Wann schreibt er?`}</legend>
						{MODES.map((option) => (
							<label key={option.value} className="cw-choice">
								<input type="radio" name="mode" checked={mode === option.value} onChange={() => setMode(option.value)} />
								<span>
									<span className="block font-semibold">{option.title}</span>
									<span className="cw-note block">{option.note}</span>
								</span>
							</label>
						))}
					</fieldset>
					{own && (
						<p className="cw-note">{t`Von selbst geschrieben heute: ${own.auto_today} von ${own.auto_limit} Nachrichten. Aufträge zählen mit, Antworten auf @ nicht.`}</p>
					)}
					{models.length > 0 && <ModelField label={t`Modell`} models={models} value={model} standard={standard} onOpen={() => setPicking(true)} />}
					<section>
						<h3 className="cw-label mb-2">{t`Persona in diesem Kanal (freiwillig)`}</h3>
						{agent.persona_locked ? (
							<p className="cw-note">{t`Wie dieser Agent auftritt, hat der Betreiber festgelegt.`}</p>
						) : (
							<PersonaFields persona={persona} onChange={(change) => setPersona((last) => ({ ...last, ...change }))} onTry={(wanted) => crewApi.tryPersona(agent.id, wanted, channel.id)} />
						)}
					</section>
					<p className="cw-note">{agent.internet ? t`${READS_NOTE} Sucht er im Internet, gehen die Suchbegriffe an einen Suchdienst.` : READS_NOTE}</p>
					{own && (
						<div className="border-t pt-2" style={{ borderColor: 'var(--cw-line)' }}>
							<button type="button" className="cw-act" onClick={() => open({ kind: 'jobs', channel })}>
								<Icon name="calendar-check" />
								{t`Aufträge`}
							</button>
							<button type="button" className="cw-act" onClick={() => open({ kind: 'remove-agent', channel, agentId: agent.id })}>
								<Icon name="sign-out" />
								{t`Aus dem Kanal nehmen`}
							</button>
						</div>
					)}
					<Problem text={problem} />
				</div>
			</SheetBody>
			<SheetFooter>
				<button type="submit" className="cw-btn" data-kind="main" disabled={busy}>
					{own ? t`Speichern` : t`Einfügen`}
				</button>
			</SheetFooter>
		</form>
	);
}

/** Tasks an agent does by itself at a set time. */
export function Jobs({ view, channel }: { view: CrewView; channel: CrewChannel }) {
	const { me, complain } = useCrew();
	const [round, setRound] = useState(0);
	const [editing, setEditing] = useState<CrewJob | 'new' | null>(null);
	const { data, error } = useLoaded(`${channel.id}-${round}`, () => crewApi.jobs(channel.id));
	const mine = channel.manages;
	const reload = () => setRound((n) => n + 1);
	const names = new Map(view.agents.map((a) => [a.id, a.name]));

	if (editing) {
		return (
			<JobForm
				view={view}
				channel={channel}
				job={editing === 'new' ? null : editing}
				onDone={() => {
					setEditing(null);
					reload();
				}}
			/>
		);
	}
	return (
		<>
			<SheetHeader title={t`Aufträge`} description={t`${channelTitle(channel)}, Zeiten in deutscher Zeit`} />
			<SheetBody>
				<Problem text={error} />
				{data?.length === 0 && <p className="cw-note">{t`Noch keine. Zum Beispiel: „Fass jeden Sonntag um 18 Uhr zusammen, was offen geblieben ist.“`}</p>}
				<ul>
					{data?.map((job) => (
						<li key={job.id} className="cw-line">
							<button type="button" className="min-w-0 flex-1 text-left" disabled={!mine} onClick={() => setEditing(job)}>
								<span className="line-clamp-2 font-medium">{job.prompt}</span>
								<span className="cw-note block">{`${names.get(job.agent_id) ?? t`Agent`} · ${scheduleLabel(job.days, job.time, job.date)}`}</span>
								{job.last_error ? (
									<span className="block text-sm" style={{ color: 'var(--cw-hot)' }}>
										{job.last_error}
									</span>
								) : (
									job.last_run && <span className="cw-label block">{t({ message: `Zuletzt ${momentLabel(job.last_run)}`, context: 'task' })}</span>
								)}
							</button>
							{mine && (
								<Switch
									on={job.active}
									label={t`Auftrag aktiv`}
									onChange={(active) => void crewApi.saveJob(channel.id, { ...job, active }, job.id).then(reload, (e: Error) => complain(e.message))}
								/>
							)}
						</li>
					))}
				</ul>
				{mine && (
					<button type="button" className="cw-btn mt-4 w-full" data-kind="plain" disabled={view.channelAgents.length === 0} onClick={() => setEditing('new')}>
						<Icon name="plus" className="h-4 w-4" />
						{t`Neuer Auftrag`}
					</button>
				)}
				{mine && view.channelAgents.length === 0 && <p className="cw-note mt-2">{t`Füg zuerst einen Agenten in den Kanal ein.`}</p>}
			</SheetBody>
		</>
	);
}

function JobForm({ view, channel, job, onDone }: { view: CrewView; channel: CrewChannel; job: CrewJob | null; onDone: () => void }) {
	const [agent, setAgent] = useState(job?.agent_id ?? view.channelAgents[0]?.agent_id ?? '');
	const [prompt, setPrompt] = useState(job?.prompt ?? '');
	const [repeat, setRepeat] = useState(job ? job.days > 0 : true);
	const [days, setDays] = useState(job?.days || 31);
	const [time, setTime] = useState(job?.time ?? '08:00');
	const [date, setDate] = useState(job?.date ?? '');
	const [problem, save, busy] = useActionState(
		() =>
			attempt(async () => {
				await crewApi.saveJob(channel.id, { agent_id: agent, prompt, days: repeat ? days : 0, time, date: repeat ? '' : date, active: true }, job?.id);
				onDone();
			}),
		null
	);
	const [removeProblem, remove, removing] = useActionState(
		() =>
			attempt(async () => {
				await crewApi.deleteJob(channel.id, job!.id);
				onDone();
			}),
		null
	);
	const asked = useAsked();
	const names = new Map(view.agents.map((a) => [a.id, a.name]));
	const complete = prompt.trim() && time && (repeat ? days > 0 : date);
	return (
		<form className="flex min-h-0 flex-col" onSubmit={submitTo(() => asked(() => press(save)))}>
			<SheetHeader title={job ? t`Auftrag ändern` : t`Neuer Auftrag`} description={channelTitle(channel)} />
			<SheetBody>
				<div className="space-y-4">
					<label className="block">
						<span className="cw-label mb-1.5 block">{t`Was soll er tun?`}</span>
						<textarea
							className="cw-input"
							rows={4}
							maxLength={1000}
							value={prompt}
							placeholder={t`Zum Beispiel: Such drei Ausflugsziele im Umkreis von 50 km für das Wochenende.`}
							onChange={(event) => setPrompt(event.target.value)}
						/>
					</label>
					<label className="block">
						<span className="cw-label mb-1.5 block">{t`Wer?`}</span>
						<select className="cw-input" value={agent} onChange={(event) => setAgent(event.target.value)}>
							{view.channelAgents.map((a) => (
								<option key={a.agent_id} value={a.agent_id}>
									{names.get(a.agent_id) ?? t`Agent`}
								</option>
							))}
						</select>
					</label>
					<div className="flex flex-wrap gap-1.5" role="group" aria-label={t`Wie oft?`}>
						<button type="button" className="cw-chip" aria-pressed={repeat} onClick={() => setRepeat(true)}>
							{t`Regelmäßig`}
						</button>
						<button type="button" className="cw-chip" aria-pressed={!repeat} onClick={() => setRepeat(false)}>
							{t`Einmal`}
						</button>
					</div>
					{repeat && (
						<div className="flex flex-wrap gap-1.5" role="group" aria-label={t`Wochentage`}>
							{WEEKDAYS.map((name, i) => (
								<button key={name} type="button" className="cw-day" aria-pressed={(days & (1 << i)) !== 0} onClick={() => setDays((last) => last ^ (1 << i))}>
									{name}
								</button>
							))}
						</div>
					)}
					<div className="flex gap-3">
						{!repeat && (
							<label className="min-w-0 flex-1">
								<span className="cw-label mb-1.5 block">{t`Tag`}</span>
								<input className="cw-input appearance-none" type="date" value={date} onChange={(event) => setDate(event.target.value)} />
							</label>
						)}
						<label className="min-w-0 flex-1">
							<span className="cw-label mb-1.5 block">{t`Uhrzeit`}</span>
							<input className="cw-input appearance-none" type="time" value={time} onChange={(event) => setTime(event.target.value)} />
						</label>
					</div>
					<p className="cw-note">{t`Jeder Lauf zählt als eine selbstständige Nachricht.`}</p>
					<Problem text={problem ?? removeProblem} />
				</div>
			</SheetBody>
			<SheetFooter>
				{job && (
					<button type="button" className="cw-btn" data-kind="danger" disabled={removing} onClick={() => press(remove)}>
						{t`Löschen`}
					</button>
				)}
				<button type="submit" className="cw-btn" data-kind="main" disabled={busy || !complete}>
					{t`Speichern`}
				</button>
			</SheetFooter>
		</form>
	);
}
