import { t } from '@lingui/core/macro';
import { useActionState, useState } from 'react';
import { readNumber, type AdminAgent, type AdminModel, type ManageApi, type ManageSetup } from '$lib/crew/adminApi';
import { submitTo } from '$lib/react/submitTo';
import { Icon } from '../ui/Icon';
import { SheetBody, SheetFooter, SheetHeader } from '../ui/BottomSheet';
import { AgentTexts, personaOf, personaPart, Toggle, VoiceField } from './AgentFields';
import { useCrew } from './context';
import { AgentFace } from './Face';
import { ModelField, ModelList, type ModelDefault } from './ModelCards';
import { attempt, CrewSheet, press, Problem } from './parts';
import { PersonaFields } from './PersonaFields';

/** Agents somebody runs for others: the superadmin for the whole app, an owner for their server. */

/** `open`: without a model it takes the usual one */
function newAgent(models: readonly AdminModel[], open: boolean): AdminAgent {
	return {
		id: '', name: '', description: '', role: '', model_id: open ? '' : (models[0]?.id ?? ''), voice_model_id: '', fallback_id: '', internet: false, persona_text: '', persona_name: '', persona_avatar: '',
		persona_locked: false, max_tokens: 1200, auto_daily: 10, active: true, voice: 'mia', owner_id: ''
	};
}

interface Props {
	setup: ManageSetup;
	api: ManageApi;
	/** What counts if somebody leaves a model open. Without one an agent has to have a model. */
	usual?: ModelDefault;
	substitute: ModelDefault;
	/** Who may give an agent another persona, unless it is locked */
	others: string;
	/** Agents users have made, with the names of their owners */
	owners?: Record<string, string>;
	onChange: () => void;
}

export function Agents({ setup, api, usual, substitute, others: people, owners = {}, onChange }: Props) {
	const [editing, setEditing] = useState<AdminAgent | null>(null);
	const names = new Map(setup.models.map((m) => [m.id, m.name]));
	const own = setup.agents.filter((a) => !a.owner_id);
	const others = setup.agents.filter((a) => a.owner_id);
	const factsOf = (agent: AdminAgent) =>
		[
			agent.owner_id && (owners[agent.owner_id] ? t`von ${owners[agent.owner_id]}` : t`von gelöschtem Konto`),
			names.get(agent.model_id) ?? (agent.owner_id ? t`übliches Modell` : usual ? t`folgt der Schnellwahl` : t`ohne Modell`),
			agent.internet && t`Internet`,
			(agent.persona_text || agent.persona_name) && t`Persona`
		]
			.filter(Boolean)
			.join(' · ');
	const list = (agents: readonly AdminAgent[]) => (
		<ul>
			{agents.map((agent) => (
				<li key={agent.id} className="cw-line">
					<button type="button" className="flex min-w-0 flex-1 items-center gap-3 text-left" onClick={() => setEditing(agent)}>
						<AgentFace avatar={agent.persona_avatar} />
						<span className="min-w-0 flex-1">
							<span className="block font-semibold">{agent.active ? agent.name : t`${agent.name} (ausgeschaltet)`}</span>
							<span className="cw-note block truncate">{agent.description}</span>
							<span className="cw-label block truncate">{factsOf(agent)}</span>
						</span>
						<Icon name="caret-right" className="h-4 w-4" />
					</button>
				</li>
			))}
		</ul>
	);
	return (
		<>
			{list(own)}
			<button type="button" className="cw-btn w-full" data-kind="main" onClick={() => setEditing(newAgent(setup.models, !!usual))}>
				<Icon name="plus" className="h-4 w-4" />
				{t`Agent anlegen`}
			</button>
			{others.length > 0 && (
				<section>
					<h3 className="cw-label pb-1">{t`Von Nutzern angelegt`}</h3>
					<p className="cw-note">{t`Du kannst sie ändern, ausschalten und löschen. Wie viele jeder haben darf, steht unter Limits.`}</p>
					{list(others)}
				</section>
			)}
			<CrewSheet open={!!editing} size="lg" onClose={() => setEditing(null)}>
				{editing && (
					<AgentEditor
						key={editing.id}
						start={editing}
						setup={setup}
						api={api}
						standards={{ model_id: editing.owner_id ? OF_USERS : usual, fallback_id: substitute, voice_model_id: SAME }}
						people={people}
						onDone={() => {
							setEditing(null);
							onChange();
						}}
					/>
				)}
			</CrewSheet>
		</>
	);
}

const LENGTHS = [
	{ value: 500, label: t`Kurz (rund 350 Wörter)` },
	{ value: 1200, label: t`Mittel (rund 850 Wörter)` },
	{ value: 3000, label: t`Lang (rund 2.100 Wörter)` },
	{ value: 6000, label: t`Sehr lang (rund 4.200 Wörter)` }
];

type ModelPick = 'model_id' | 'fallback_id' | 'voice_model_id';

const LABELS: Record<ModelPick, string> = { model_id: t`Modell`, fallback_id: t`Ersatz, wenn es ausfällt`, voice_model_id: t`Zum Reden im Sprachkanal` };
const OF_USERS: ModelDefault = { title: t`Das übliche für eigene Agenten`, note: t`Steht unter Limits.` };
const SAME: ModelDefault = { title: t`Dasselbe`, note: t`Er redet mit dem Modell, mit dem er auch schreibt.` };

interface EditorProps {
	start: AdminAgent;
	setup: ManageSetup;
	api: ManageApi;
	standards: Record<ModelPick, ModelDefault | undefined>;
	people: string;
	onDone: () => void;
}

function AgentEditor({ start, setup: { models, voices }, api, standards, people, onDone }: EditorProps) {
	const { session } = useCrew();
	const [agent, setAgent] = useState(start);
	const [auto, setAuto] = useState(String(start.auto_daily));
	const [asking, setAsking] = useState(false);
	const [picking, setPicking] = useState<ModelPick | null>(null);
	const change = (part: Partial<AdminAgent>) => setAgent((last) => ({ ...last, ...part }));
	const autoDaily = readNumber(auto);
	const [problem, save, busy] = useActionState(
		() =>
			attempt(async () => {
				await session.run(() => api.saveAgent({ ...agent, auto_daily: Math.round(autoDaily ?? 0) }));
				onDone();
			}),
		null
	);
	const [removeProblem, remove, removing] = useActionState(
		() =>
			attempt(async () => {
				await session.run(() => api.deleteAgent(agent.id));
				onDone();
			}),
		null
	);
	const lengths = LENGTHS.some((l) => l.value === agent.max_tokens) ? LENGTHS : [...LENGTHS, { value: agent.max_tokens, label: t`${agent.max_tokens} Token` }];
	if (picking) {
		return (
			<ModelList
				title={LABELS[picking]}
				models={models}
				value={agent[picking]}
				standard={standards[picking]}
				start={picking === 'voice_model_id' ? 'quick' : 'value'}
				onChoose={(id) => change({ [picking]: id })}
				onBack={() => setPicking(null)}
			/>
		);
	}
	const field = (pick: ModelPick) => (
		<ModelField label={LABELS[pick]} models={models} value={agent[pick]} standard={standards[pick]} onOpen={() => setPicking(pick)} />
	);
	return (
		<form className="flex min-h-0 flex-col" onSubmit={submitTo(save)}>
			<SheetHeader title={start.id ? start.name : t`Agent anlegen`} />
			<SheetBody>
				<div className="space-y-5">
					<AgentTexts agent={agent} onChange={change} />
					<div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
						{field('model_id')}
						{field('fallback_id')}
						{agent.voice && field('voice_model_id')}
						<label className="block">
							<span className="cw-label mb-1.5 block">{t`Längste Antwort`}</span>
							<select className="cw-input" value={agent.max_tokens} onChange={(event) => change({ max_tokens: Number(event.target.value) })}>
								{lengths.map((l) => (
									<option key={l.value} value={l.value}>
										{l.label}
									</option>
								))}
							</select>
						</label>
						<label className="block">
							<span className="cw-label mb-1.5 block">{t`Selbstständige Nachrichten je Kanal und Tag`}</span>
							<input className="cw-input" inputMode="numeric" value={auto} onChange={(event) => setAuto(event.target.value)} />
						</label>
					</div>
					<VoiceField voice={agent.voice} voices={voices} hear={api.hearVoice} onChange={(voice) => change({ voice })} />
					<Toggle title={t`Internet`} note={t`Er darf suchen. Eine Suche kostet rund 0,5 Cent, die Suchbegriffe gehen an einen Suchdienst.`} on={agent.internet} onChange={(internet) => change({ internet })} />
					<Toggle title={t`Eingeschaltet`} note={t`Ausgeschaltet antwortet er nirgends, bleibt aber in seinen Kanälen.`} on={agent.active} onChange={(active) => change({ active })} />
					<section>
						<h3 className="cw-label mb-2">{t`Persona (freiwillig)`}</h3>
						<PersonaFields
							persona={personaOf(agent)}
							onChange={(part) => change(personaPart(part))}
							onTry={start.id ? (persona) => api.tryPersona(start.id, persona) : null}
						/>
					</section>
					<Toggle title={t`Persona sperren`} note={t`Sonst dürfen ${people} ihm in ihren Kanälen eine andere geben.`} on={agent.persona_locked} onChange={(persona_locked) => change({ persona_locked })} />
					<Problem text={problem ?? removeProblem} />
				</div>
			</SheetBody>
			<SheetFooter>
				{start.id &&
					(asking ? (
						<button type="button" className="cw-btn" data-kind="danger" disabled={removing} onClick={() => press(remove)}>
							{t`Wirklich löschen, mit seinen Aufträgen`}
						</button>
					) : (
						<button type="button" className="cw-btn" data-kind="danger" onClick={() => setAsking(true)}>
							{t`Löschen`}
						</button>
					))}
				<button type="submit" className="cw-btn" data-kind="main" disabled={busy || autoDaily === null}>
					{t`Speichern`}
				</button>
			</SheetFooter>
		</form>
	);
}
