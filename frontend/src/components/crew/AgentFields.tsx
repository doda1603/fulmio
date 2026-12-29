import { t } from '@lingui/core/macro';
import { useActionState, type ReactNode } from 'react';
import { crewApi } from '$lib/crew/api';
import type { AgentText, Persona, VoiceChoice } from '$lib/crew/types';
import { attempt, press, Problem, Switch } from './parts';

/** What all agents have in common, whoever makes them. */
export function AgentTexts({ agent, onChange }: { agent: AgentText; onChange: (part: Partial<AgentText>) => void }) {
	return (
		<>
			<label className="block">
				<span className="cw-label mb-1.5 block">{t`Name, ein Wort: so ruft man ihn mit @`}</span>
				<input className="cw-input" value={agent.name} maxLength={24} required autoComplete="off" onChange={(event) => onChange({ name: event.target.value })} />
			</label>
			<label className="block">
				<span className="cw-label mb-1.5 block">{t`Kurz: Was kann er?`}</span>
				<input className="cw-input" value={agent.description} maxLength={140} autoComplete="off" onChange={(event) => onChange({ description: event.target.value })} />
			</label>
			<label className="block">
				<span className="cw-label mb-1.5 block">{t`Aufgabe`}</span>
				<textarea
					className="cw-input"
					rows={6}
					maxLength={6000}
					required
					value={agent.role}
					placeholder={t`Du … (Was soll er tun, worauf achten, was lassen?)`}
					onChange={(event) => onChange({ role: event.target.value })}
				/>
				<span className="cw-note mt-1 block">{t`Andere sehen den Text nicht, im Gespräch kann ein Agent ihn aber verraten. Schreib nichts Geheimes hinein.`}</span>
			</label>
		</>
	);
}

/** An agent keeps its persona in three fields, the form for it knows one object. */
export const personaOf = (agent: AgentText): Persona => ({ text: agent.persona_text, name: agent.persona_name, avatar: agent.persona_avatar });

export function personaPart(part: Partial<Persona>): Partial<AgentText> {
	const next: Partial<AgentText> = {};
	if (part.text !== undefined) next.persona_text = part.text;
	if (part.name !== undefined) next.persona_name = part.name;
	if (part.avatar !== undefined) next.persona_avatar = part.avatar;
	return next;
}

/** `hear` fetches a sample, on the account that pays for the agent */
export function VoiceField({ voice, voices, hear: sample = crewApi.hearVoice, onChange }: { voice: string; voices: readonly VoiceChoice[]; hear?: (voice: string) => Promise<Blob>; onChange: (voice: string) => void }) {
	const [problem, hear, busy] = useActionState(
		() =>
			attempt(async () => {
				const url = URL.createObjectURL(await sample(voice));
				const player = new Audio(url);
				player.onended = () => URL.revokeObjectURL(url);
				await player.play();
			}),
		null
	);
	return (
		<div>
			<div className="flex items-end gap-2">
				<label className="block min-w-0 flex-1">
					<span className="cw-label mb-1.5 block">{t`Stimme in Sprachkanälen`}</span>
					<select className="cw-input" value={voice} onChange={(event) => onChange(event.target.value)}>
						{voices.map((v) => (
							<option key={v.id} value={v.id}>
								{v.name}
							</option>
						))}
						<option value="">{t`Keine, antwortet nur schriftlich`}</option>
					</select>
				</label>
				<button type="button" className="cw-btn" data-kind="plain" disabled={!voice || busy} onClick={() => press(hear)}>
					{t`Anhören`}
				</button>
			</div>
			<Problem text={problem} />
		</div>
	);
}

export function Toggle({ title, note, on, onChange }: { title: string; note: ReactNode; on: boolean; onChange: (on: boolean) => void }) {
	return (
		<div className="flex items-start gap-3">
			<div className="min-w-0 flex-1">
				<p className="font-semibold">{title}</p>
				<p className="cw-note">{note}</p>
			</div>
			<Switch on={on} label={title} onChange={onChange} />
		</div>
	);
}
