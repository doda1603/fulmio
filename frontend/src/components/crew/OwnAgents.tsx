import { t } from '@lingui/core/macro';
import { useActionState, useState } from 'react';
import { crewApi } from '$lib/crew/api';
import type { CrewView } from '$lib/crew/session';
import type { OwnAgent, OwnAgents as Offer } from '$lib/crew/types';
import { submitTo } from '$lib/react/submitTo';
import { useLoaded } from '$lib/react/useLoaded';
import { SheetBody, SheetFooter, SheetHeader } from '../ui/BottomSheet';
import { Icon } from '../ui/Icon';
import { AgentTexts, personaOf, personaPart, Toggle, VoiceField } from './AgentFields';
import { useCrew } from './context';
import { AgentFace } from './Face';
import { ModelField, ModelList } from './ModelCards';
import { attempt, press, Problem } from './parts';
import { PersonaFields } from './PersonaFields';

const EMPTY: OwnAgent = {
	id: '', name: '', description: '', role: '', model_id: '', voice_model_id: '', internet: false, persona_text: '', persona_name: '', persona_avatar: '', voice: 'mia', active: true
};

const USUAL = { title: t`Das übliche`, note: t`Was der Betreiber für eigene Agenten festgelegt hat.` };
const SAME = { title: t`Dasselbe`, note: t`Er redet mit dem Modell, mit dem er auch schreibt.` };

/** Agents somebody has made. The superadmin makes those for everybody and does it in the settings. */
export function OwnAgents({ view }: { view: CrewView }) {
	const [round, setRound] = useState(0);
	const [editing, setEditing] = useState<OwnAgent | null>(null);
	const { data, error } = useLoaded(`own-${round}`, () => crewApi.ownAgents());
	if (editing && data) {
		return (
			<OwnAgentForm
				view={view}
				start={editing}
				offer={data}
				onDone={() => {
					setEditing(null);
					setRound((n) => n + 1);
				}}
			/>
		);
	}
	const full = !!data && data.agents.length >= data.most;
	return (
		<>
			<SheetHeader title={t`Deine Agenten`} description={t`Nur du kannst sie rufen und in deine eigenen Kanäle einfügen. Dort darf sie jeder ansprechen.`} />
			<SheetBody>
				<Problem text={error} />
				{!data && !error && (
					<p className="cw-note" role="status">
						{t`Wird geladen…`}
					</p>
				)}
				{data?.agents.length === 0 && data.most > 0 && <p className="cw-note">{t`Noch keiner. Du gibst ihm eine Aufgabe und, wenn du magst, eine Persönlichkeit.`}</p>}
				<ul>
					{data?.agents.map((agent) => (
						<li key={agent.id}>
							<button type="button" className="cw-act" onClick={() => setEditing(agent)}>
								<AgentFace avatar={agent.persona_avatar} />
								<span className="min-w-0 flex-1 py-2 text-left">
									<span className="block font-semibold">{agent.active ? agent.name : t`${agent.name} (vom Betreiber ausgeschaltet)`}</span>
									<span className="cw-note block">{agent.description}</span>
								</span>
								<Icon name="caret-right" className="h-4 w-4" />
							</button>
						</li>
					))}
				</ul>
				{data && (
					<>
						<button type="button" className="cw-btn mt-4 w-full" data-kind="main" disabled={full} onClick={() => setEditing(EMPTY)}>
							<Icon name="plus" className="h-4 w-4" />
							{t`Agent anlegen`}
						</button>
						<p className="cw-note mt-2">
							{data.most === 0 ? t`Der Betreiber lässt gerade keine eigenen Agenten zu.` : t`${data.agents.length} von ${data.most}. Jede Frage zählt zum Tagesbudget dessen, der sie stellt. Auf Servern mit eigenem OpenRouter-Konto entscheidet deren Besitzer, ob sie mitdürfen.`}
						</p>
					</>
				)}
			</SheetBody>
		</>
	);
}

function OwnAgentForm({ view, start, offer, onDone }: { view: CrewView; start: OwnAgent; offer: Offer; onDone: () => void }) {
	const { session } = useCrew();
	const [agent, setAgent] = useState(start);
	const [asking, setAsking] = useState(false);
	const [picking, setPicking] = useState<'model_id' | 'voice_model_id' | null>(null);
	const change = (part: Partial<OwnAgent>) => setAgent((last) => ({ ...last, ...part }));
	const [problem, save, busy] = useActionState(
		() =>
			attempt(async () => {
				await session.run((api) => api.saveOwnAgent(agent));
				onDone();
			}),
		null
	);
	const [removeProblem, remove, removing] = useActionState(
		() =>
			attempt(async () => {
				await session.run((api) => api.deleteOwnAgent(agent.id));
				onDone();
			}),
		null
	);
	if (picking) {
		const talking = picking === 'voice_model_id';
		return (
			<ModelList
				title={talking ? t`Modell zum Reden` : t`Modell`}
				models={view.models}
				value={agent[picking]}
				standard={talking ? SAME : USUAL}
				start={talking ? 'quick' : 'value'}
				daily={view.dailyUsd}
				onChoose={(id) => change({ [picking]: id })}
				onBack={() => setPicking(null)}
			/>
		);
	}
	return (
		<form className="flex min-h-0 flex-col" onSubmit={submitTo(save)}>
			<SheetHeader title={start.id ? start.name : t`Eigenen Agenten anlegen`} />
			<SheetBody>
				<div className="space-y-5">
					<AgentTexts agent={agent} onChange={change} />
					{view.models.length > 0 && (
						<>
							<ModelField label={t`Modell`} models={view.models} value={agent.model_id} standard={USUAL} onOpen={() => setPicking('model_id')} />
							{agent.voice && <ModelField label={t`Modell zum Reden im Sprachkanal`} models={view.models} value={agent.voice_model_id} standard={SAME} onOpen={() => setPicking('voice_model_id')} />}
						</>
					)}
					<VoiceField voice={agent.voice} voices={offer.voices} onChange={(voice) => change({ voice })} />
					{offer.internet && (
						<Toggle title={t`Internet`} note={t`Er darf suchen. Das kostet mehr vom Tagesbudget, und die Suchbegriffe gehen an einen Suchdienst.`} on={agent.internet} onChange={(internet) => change({ internet })} />
					)}
					<section>
						<h3 className="cw-label mb-2">{t`Persona (freiwillig)`}</h3>
						<PersonaFields persona={personaOf(agent)} onChange={(part) => change(personaPart(part))} onTry={start.id ? (persona) => crewApi.tryOwnAgent(start.id, persona) : null} />
					</section>
					<p className="cw-note">{t`Seine Aufgabe sehen nur du und der Betreiber der App.`}</p>
					<Problem text={problem ?? removeProblem} />
				</div>
			</SheetBody>
			<SheetFooter>
				{start.id && (
					<button type="button" className="cw-btn" data-kind="danger" disabled={removing} onClick={() => (asking ? press(remove) : setAsking(true))}>
						{asking ? t`Wirklich löschen, auch aus deinen Kanälen` : t`Löschen`}
					</button>
				)}
				<button type="submit" className="cw-btn" data-kind="main" disabled={busy}>
					{t`Speichern`}
				</button>
			</SheetFooter>
		</form>
	);
}
