import { t } from '@lingui/core/macro';
import { useActionState, useState } from 'react';
import { crewApi } from '$lib/crew/api';
import { MAX_MEMORY, MAX_SKILL_BODY, MAX_SKILL_NAME, MAX_SKILL_NOTE, originOf } from '$lib/crew/notes';
import type { CrewView } from '$lib/crew/session';
import type { CrewChannel, CrewMemory, CrewSkill, SkillText } from '$lib/crew/types';
import { submitTo } from '$lib/react/submitTo';
import { useLoaded } from '$lib/react/useLoaded';
import { SheetBody, SheetFooter, SheetHeader } from '../ui/BottomSheet';
import { Icon } from '../ui/Icon';
import { Toggle } from './AgentFields';
import { useCrew } from './context';
import { MessageBody } from './MessageBody';
import { attempt, channelTitle, press, Problem } from './parts';

interface Props {
	view: CrewView;
	channel: CrewChannel;
}

/** What the agents of a channel know from earlier conversations. Every member sees it. */
export function Memory({ view, channel }: Props) {
	const { me, session } = useCrew();
	const [round, setRound] = useState(0);
	const [text, setText] = useState('');
	const [editing, setEditing] = useState<string | null>(null);
	const owner = channel.manages;
	// No agent reads it between two people any more, and what is new there is encrypted. What is left can only go.
	const over = channel.kind === 'direct';
	// An agent may write something down while the sheet is open
	const { data, error } = useLoaded(`${channel.id}-${round}-${view.notes.memories}`, () => crewApi.memory(channel.id));
	const [problem, run, busy] = useActionState(
		(_: string | null, action: () => Promise<unknown>) =>
			attempt(async () => {
				await session.run(action);
				setEditing(null);
				setRound((n) => n + 1);
			}),
		null
	);
	const act = (action: () => Promise<unknown>) => press(() => run(action));
	const add = submitTo(() =>
		run(async () => {
			await crewApi.saveMemory(channel.id, text);
			setText('');
		})
	);
	return (
		<>
			<SheetHeader title={t`Gedächtnis`} description={t`${channelTitle(channel)}. Das wissen die Agenten, die fest in diesem Kanal sind. Alle Mitglieder sehen es.`} />
			<SheetBody>
				<div className="space-y-4">
					<Problem text={error ?? problem} />
					{over && <p className="cw-note">{t`Zu zweit gibt es keine Agenten mehr, die das lesen. Diese Notizen sind nicht verschlüsselt, du kannst sie löschen.`}</p>}
					{!over && data?.entries.length === 0 && <p className="cw-note">{t`Noch nichts. Sag einem Agenten zum Beispiel: „Merk dir, dass der Müll dienstags abgeholt wird.“`}</p>}
					<ul>
						{data?.entries.map((entry) =>
							editing === entry.id ? (
								<li key={entry.id} className="py-2">
									<MemoryEditor entry={entry} busy={busy} onSave={(next) => act(() => crewApi.saveMemory(channel.id, next, entry.id))} onClose={() => setEditing(null)} />
								</li>
							) : (
								<li key={entry.id} className="cw-line">
									<div className="min-w-0 flex-1">
										<p>{entry.text}</p>
										<p className="cw-label">{entry.hidden ? t`Aus der privaten Zeit, Agenten nutzen es nicht mehr` : originOf(entry)}</p>
										{entry.hidden && owner && (
											<button type="button" className="cw-chip mt-1.5" disabled={busy} onClick={() => act(() => crewApi.saveMemory(channel.id, entry.text, entry.id, true))}>
												{t`Wieder freigeben`}
											</button>
										)}
									</div>
									{entry.may_change && (
										<>
											{!over && (
												<button type="button" className="cw-icon" aria-label={t`Ändern: ${entry.text}`} data-tip={t`Ändern`} onClick={() => setEditing(entry.id)}>
													<Icon name="pencil-simple" className="h-4 w-4" />
												</button>
											)}
											<button type="button" className="cw-icon" aria-label={t`Löschen: ${entry.text}`} data-tip={t`Löschen`} disabled={busy} onClick={() => act(() => crewApi.deleteMemory(channel.id, entry.id))}>
												<Icon name="trash" className="h-4 w-4" />
											</button>
										</>
									)}
								</li>
							)
						)}
					</ul>
					{!over && data && (
						<form className="flex gap-2" onSubmit={add}>
							<input className="cw-input min-w-0 flex-1" aria-label={t`Neue Notiz`} placeholder={t`Selbst etwas eintragen`} maxLength={MAX_MEMORY} value={text} onChange={(event) => setText(event.target.value)} />
							<button type="submit" className="cw-btn" data-kind="main" disabled={busy || !text.trim()}>
								{t`Merken`}
							</button>
						</form>
					)}
					{owner && data && (
						<div className="border-t pt-4" style={{ borderColor: 'var(--cw-line)' }}>
							<Toggle
								title={t`Agenten dürfen sich hier etwas merken`}
								note={t`Ausgeschaltet merken sie sich nichts Neues und lesen auch nicht nach. Was hier steht, bleibt stehen.`}
								on={data.on}
								onChange={(on) => act(() => crewApi.switchMemory(channel.id, on))}
							/>
						</div>
					)}
				</div>
			</SheetBody>
		</>
	);
}

function MemoryEditor({ entry, busy, onSave, onClose }: { entry: CrewMemory; busy: boolean; onSave: (text: string) => void; onClose: () => void }) {
	const [text, setText] = useState(entry.text);
	return (
		<form className="space-y-2" onSubmit={submitTo(() => onSave(text))}>
			<textarea className="cw-input" rows={2} aria-label={t`Notiz`} maxLength={MAX_MEMORY} value={text} onChange={(event) => setText(event.target.value)} />
			<div className="flex justify-end gap-2">
				<button type="button" className="cw-btn" data-kind="plain" onClick={onClose}>
					{t`Abbrechen`}
				</button>
				<button type="submit" className="cw-btn" data-kind="main" disabled={busy || !text.trim()}>
					{t`Speichern`}
				</button>
			</div>
		</form>
	);
}

/** Guides for tasks that come up again. Agents propose them, the owner of the channel decides. */
export function Skills({ view, channel }: Props) {
	const { me, session } = useCrew();
	const [round, setRound] = useState(0);
	const [chosen, setChosen] = useState<string | null>(null);
	const { notes } = view;
	const owner = channel.manages;
	const { data, error } = useLoaded(`${channel.id}-${round}-${notes.skills}-${notes.proposals}`, () => crewApi.skills(channel.id));
	const done = () => {
		setChosen(null);
		setRound((n) => n + 1);
	};
	const skill = data && [...data.own, ...data.shared].find((s) => s.id === chosen);
	if (chosen === 'new') {
		return <SkillForm start={null} description={channelTitle(channel)} onSave={(next) => session.run((api) => api.saveSkill(channel.id, next))} onDone={done} />;
	}
	if (skill) {
		const own = data.own.includes(skill);
		return <SkillView key={skill.id} skill={skill} channel={channel} mine={owner && own} shared={!own} onDone={done} />;
	}
	const proposals = data?.own.filter((s) => s.proposed) ?? [];
	const line = (s: CrewSkill) => (
		<li key={s.id}>
			<button type="button" className="cw-act" onClick={() => setChosen(s.id)}>
				<Icon name="toolbox" />
				<span className="min-w-0 flex-1 py-2 text-left">
					<span className="block font-semibold">{s.name}</span>
					<span className="cw-note block">{s.note}</span>
				</span>
				<Icon name="caret-right" className="h-4 w-4" />
			</button>
		</li>
	);
	return (
		<>
			<SheetHeader title={t`Skills`} description={t`${channelTitle(channel)}. Anleitungen, nach denen Agenten Aufgaben erledigen, die wiederkommen.`} />
			<SheetBody>
				<div className="space-y-5">
					<Problem text={error} />
					{proposals.length > 0 && (
						<section>
							<h3 className="cw-label">{owner ? t`Vorgeschlagen, du entscheidest` : t`Vorgeschlagen, wer den Kanal verwaltet, entscheidet`}</h3>
							<ul>{proposals.map(line)}</ul>
						</section>
					)}
					<section>
						<h3 className="cw-label">{t`In diesem Kanal`}</h3>
						{data && data.own.length === proposals.length && <p className="cw-note py-2">{t`Noch keine. Hast du mit einem Agenten einen guten Ablauf gefunden, bitte ihn, daraus einen Skill zu machen.`}</p>}
						<ul>{data?.own.filter((s) => !s.proposed).map(line)}</ul>
						{owner && (
							<button type="button" className="cw-btn mt-2 w-full" data-kind="plain" onClick={() => setChosen('new')}>
								<Icon name="plus" className="h-4 w-4" />
								{t`Selbst einen schreiben`}
							</button>
						)}
					</section>
					{data && data.shared.length > 0 && (
						<section>
							<h3 className="cw-label">{t`Für alle Kanäle`}</h3>
							<ul>{data.shared.map(line)}</ul>
						</section>
					)}
				</div>
			</SheetBody>
		</>
	);
}

function SkillView({ skill, channel, mine, shared, onDone }: { skill: CrewSkill; channel: CrewChannel; mine: boolean; shared: boolean; onDone: () => void }) {
	const { me, session } = useCrew();
	const [editing, setEditing] = useState(false);
	const [problem, run, busy] = useActionState(
		(_: string | null, action: () => Promise<unknown>) =>
			attempt(async () => {
				await session.run(action);
				onDone();
			}),
		null
	);
	const act = (action: () => Promise<unknown>) => press(() => run(action));
	if (editing) return <SkillForm start={skill} description={channelTitle(channel)} onSave={(next) => session.run((api) => api.saveSkill(channel.id, next, skill.id))} onDone={onDone} />;
	return (
		<>
			<SheetHeader title={skill.name} description={skill.note} />
			<SheetBody>
				<div className="space-y-3">
					<div className="rounded-2xl p-3" style={{ background: 'var(--cw-raise)' }}>
						<MessageBody body={skill.body} me={me.name} />
					</div>
					<p className="cw-note">{shared ? t`Gilt in allen Kanälen, vom Betreiber der App.` : originOf(skill)}</p>
					{skill.hidden && <p className="cw-note">{t`Aus der privaten Zeit des Kanals. Agenten nutzen ihn erst wieder, wenn du ihn speicherst.`}</p>}
					{skill.proposed && <p className="cw-note">{t`Bis jemand zustimmt, der den Kanal verwaltet, nutzt ihn kein Agent. Gibt es schon einen Skill mit diesem Namen, ersetzt der Vorschlag ihn.`}</p>}
					<Problem text={problem} />
				</div>
			</SheetBody>
			<SheetFooter>
				<button type="button" className="cw-btn" data-kind="plain" onClick={onDone}>
					{t`Zurück`}
				</button>
				{mine && (
					<button type="button" className="cw-btn" data-kind="danger" disabled={busy} onClick={() => act(() => crewApi.deleteSkill(channel.id, skill.id))}>
						{skill.proposed ? t`Verwerfen` : t`Löschen`}
					</button>
				)}
				{mine && skill.proposed && (
					<button type="button" className="cw-btn" data-kind="main" disabled={busy} onClick={() => act(() => crewApi.acceptSkill(channel.id, skill.id))}>
						{t`Übernehmen`}
					</button>
				)}
				{mine && !skill.proposed && (
					<button type="button" className="cw-btn" data-kind="main" onClick={() => setEditing(true)}>
						{t`Ändern`}
					</button>
				)}
			</SheetFooter>
		</>
	);
}

/** Also for the skills of the superadmin, which hold in all channels. */
export function SkillForm({ start, description, onSave, onRemove, onDone }: { start: CrewSkill | null; description: string; onSave: (skill: SkillText) => Promise<unknown>; onRemove?: () => Promise<unknown>; onDone: () => void }) {
	const [skill, setSkill] = useState<SkillText>({ name: start?.name ?? '', note: start?.note ?? '', body: start?.body ?? '' });
	const change = (part: Partial<SkillText>) => setSkill((last) => ({ ...last, ...part }));
	const [problem, run, busy] = useActionState(
		(_: string | null, action: () => Promise<unknown>) =>
			attempt(async () => {
				await action();
				onDone();
			}),
		null
	);
	return (
		<form className="flex min-h-0 flex-col" onSubmit={submitTo(() => run(() => onSave(skill)))}>
			<SheetHeader title={start ? start.name : t`Neuer Skill`} description={description} />
			<SheetBody>
				<div className="space-y-4">
					<label className="block">
						<span className="cw-label mb-1.5 block">{t`Name`}</span>
						<input className="cw-input" required maxLength={MAX_SKILL_NAME} autoComplete="off" value={skill.name} onChange={(event) => change({ name: event.target.value })} />
					</label>
					<label className="block">
						<span className="cw-label mb-1.5 block">{t`Wann hilft er? Daran erkennt ein Agent, dass er passt`}</span>
						<input className="cw-input" required maxLength={MAX_SKILL_NOTE} autoComplete="off" placeholder={t`Zum Beispiel: Wenn jemand ein Grillfest plant`} value={skill.note} onChange={(event) => change({ note: event.target.value })} />
					</label>
					<label className="block">
						<span className="cw-label mb-1.5 block">{t`Anleitung, Schritt für Schritt`}</span>
						<textarea className="cw-input" required rows={10} maxLength={MAX_SKILL_BODY} value={skill.body} onChange={(event) => change({ body: event.target.value })} />
					</label>
					<p className="cw-note">{t`Ein Skill sagt, wie ein Agent vorgeht. Neue Rechte gibt er ihm nicht.`}</p>
					<Problem text={problem} />
				</div>
			</SheetBody>
			<SheetFooter>
				<button type="button" className="cw-btn" data-kind="plain" onClick={onDone}>
					{t`Zurück`}
				</button>
				{onRemove && (
					<button type="button" className="cw-btn" data-kind="danger" disabled={busy} onClick={() => press(() => run(onRemove))}>
						{t`Löschen`}
					</button>
				)}
				<button type="submit" className="cw-btn" data-kind="main" disabled={busy}>
					{t`Speichern`}
				</button>
			</SheetFooter>
		</form>
	);
}
