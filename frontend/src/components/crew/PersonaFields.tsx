import { t } from '@lingui/core/macro';
import { useActionState, useRef, useState } from 'react';
import { crewApi, problemOf } from '$lib/crew/api';
import { prepareAvatar } from '$lib/crew/images';
import { MAX_PERSONA, MAX_PERSONA_NAME, PERSONA_IDEAS } from '$lib/crew/personas';
import type { Persona } from '$lib/crew/types';
import { useAsked } from './AiConsent';
import { useCrew } from './context';
import { AgentFace } from './Face';
import { MessageBody } from './MessageBody';
import { attempt, press, Problem } from './parts';

interface Props {
	persona: Persona;
	onChange: (change: Partial<Persona>) => void;
	/** Answers with this persona, null if there is no agent to ask yet */
	onTry: ((persona: Persona) => Promise<string>) | null;
}

/** How an agent appears: manner, name and picture, all of it optional. */
export function PersonaFields({ persona, onChange, onTry }: Props) {
	const { me, complain } = useCrew();
	const asked = useAsked();
	const file = useRef<HTMLInputElement>(null);
	const [sample, setSample] = useState<string | null>(null);
	const [problem, ask, asking] = useActionState(
		() =>
			attempt(async () => {
				setSample(null);
				setSample(await onTry!(persona));
			}),
		null
	);
	const [, upload, uploading] = useActionState(async (_: null, picked: File) => {
		await prepareAvatar(picked)
			.then((blob) => crewApi.uploadAvatar(blob))
			.then(
				(avatar) => onChange({ avatar }),
				(error) => complain(problemOf(error))
			);
		return null;
	}, null);

	return (
		<div className="space-y-3">
			<div className="flex flex-wrap gap-1.5">
				{PERSONA_IDEAS.map((idea) => (
					<button key={idea.title} type="button" className="cw-chip" aria-pressed={persona.text === idea.text} onClick={() => onChange({ text: idea.text })}>
						{idea.title}
					</button>
				))}
			</div>
			<label className="block">
				<span className="cw-label mb-1.5 block">{t`Charakter und Ton`}</span>
				<textarea
					className="cw-input"
					rows={4}
					maxLength={MAX_PERSONA}
					value={persona.text}
					placeholder={t`Zum Beispiel: Du bist geduldig und erklärst alles in einfachen Bildern.`}
					onChange={(event) => onChange({ text: event.target.value })}
				/>
			</label>
			<div className="flex items-end gap-3">
				<input
					ref={file}
					type="file"
					accept="image/*"
					hidden
					onChange={(event) => {
						const [picked] = event.target.files ?? [];
						event.target.value = '';
						if (picked) press(() => upload(picked));
					}}
				/>
				<button type="button" className="relative rounded-full" aria-label={t`Bild wählen`} title={t`Bild wählen`} disabled={uploading} onClick={() => file.current?.click()}>
					<AgentFace avatar={persona.avatar} size={48} />
				</button>
				<label className="min-w-0 flex-1">
					<span className="cw-label mb-1.5 block">{t`Name im Chat (freiwillig)`}</span>
					<input className="cw-input" maxLength={MAX_PERSONA_NAME} autoComplete="off" value={persona.name} onChange={(event) => onChange({ name: event.target.value })} />
				</label>
			</div>
			<div className="flex flex-wrap gap-2">
				{onTry && (
					<button type="button" className="cw-btn" data-kind="plain" disabled={asking} onClick={() => asked(() => press(ask))}>
						{asking ? t`Schreibt…` : t`Probe lesen`}
					</button>
				)}
				{persona.avatar && (
					<button type="button" className="cw-btn" data-kind="plain" onClick={() => onChange({ avatar: '' })}>
						{t`Bild entfernen`}
					</button>
				)}
			</div>
			<Problem text={problem} />
			{sample && (
				<div className="rounded-2xl p-3" style={{ background: 'var(--cw-raise)' }} role="status">
					<MessageBody body={sample} me={me.name} />
				</div>
			)}
			<p className="cw-note">{t`Die Persona ändert nur, wie der Agent klingt. Was er darf, bleibt gleich, und das Zeichen „KI“ bleibt immer stehen.`}</p>
		</div>
	);
}
