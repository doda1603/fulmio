import { t } from '@lingui/core/macro';
import { useActionState, useState } from 'react';
import { keepSentence, mayKeep } from '$lib/crew/keep';
import { limitsText, tighter } from '$lib/crew/media';
import type { ChannelKind, CrewChannel, CrewServer, NotifyLevel } from '$lib/crew/types';
import { errorText } from '$lib/react/errors';
import { submitTo } from '$lib/react/submitTo';
import { useLoaded } from '$lib/react/useLoaded';
import { PushHere } from '../push/PushHere';
import { Icon } from '../ui/Icon';
import { SheetBody, SheetFooter, SheetHeader } from '../ui/BottomSheet';
import { PageLink } from '../ui/PageLink';
import { useCrew } from './context';
import { PicturesButton } from './Filter';
import { nameOf } from './Face';
import { KeyConsent } from './KeyConsent';
import { attempt, channelTitle, press, PRIVATE_NOTE, Problem, PUBLIC_NOTE, VisibilityChoice } from './parts';

function NameFields({ name, topic, onName, onTopic }: { name: string; topic: string; onName: (v: string) => void; onTopic: (v: string) => void }) {
	return (
		<>
			<label className="block">
				<span className="cw-label mb-1.5 block">{t`Name`}</span>
				<input className="cw-input" value={name} maxLength={60} required autoComplete="off" onChange={(event) => onName(event.target.value)} />
			</label>
			<label className="block">
				<span className="cw-label mb-1.5 block">{t`Worum geht es? (freiwillig)`}</span>
				<input className="cw-input" value={topic} maxLength={300} autoComplete="off" onChange={(event) => onTopic(event.target.value)} />
			</label>
		</>
	);
}

const KINDS: { value: ChannelKind; title: string; note: string }[] = [
	{ value: 'text', title: t`Text`, note: t`Schreiben, Bilder, Agenten.` },
	{ value: 'voice', title: t({ message: 'Sprache', context: 'kind of channel' }), note: t`Miteinander reden, bis zu acht Leute zugleich. Schreiben geht dort auch.` }
];

function KindChoice({ kind, onChange }: { kind: ChannelKind; onChange: (kind: ChannelKind) => void }) {
	return (
		<fieldset className="space-y-2">
			<legend className="cw-label mb-2">{t`Was für ein Kanal?`}</legend>
			{KINDS.map((option) => (
				<label key={option.value} className="cw-choice">
					<input type="radio" name="kind" checked={kind === option.value} onChange={() => onChange(option.value)} />
					<span>
						<span className="block font-semibold">{option.title}</span>
						<span className="cw-note block">{option.note}</span>
					</span>
				</label>
			))}
		</fieldset>
	);
}

export function CreateChannel({ server, onClose }: { server: CrewServer; onClose: () => void }) {
	const { session, show } = useCrew();
	const [kind, setKind] = useState<ChannelKind>('text');
	const [name, setName] = useState('');
	const [topic, setTopic] = useState('');
	const [isPublic, setPublic] = useState(true);
	const [problem, create, busy] = useActionState(
		() =>
			attempt(async () => {
				const id = await session.run((api) => api.create(server.id, kind, name, topic, isPublic));
				onClose();
				show(id);
			}),
		null
	);
	return (
		<form className="flex min-h-0 flex-col" onSubmit={submitTo(create)}>
			<SheetHeader title={t`Kanal anlegen`} description={server.name} />
			<SheetBody>
				<div className="space-y-4">
					<KindChoice kind={kind} onChange={setKind} />
					<NameFields name={name} topic={topic} onName={setName} onTopic={setTopic} />
					<VisibilityChoice isPublic={isPublic} onChange={setPublic} />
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

/** Leads to everything that was sent here, says how long it stays */
export function FilesButton({ channel }: { channel: CrewChannel }) {
	const { open } = useCrew();
	return (
		<button type="button" className="cw-act" onClick={() => open({ kind: 'files', channel })}>
			<Icon name="images" />
			<span className="py-2 text-left">
				<span className="block">{t`Bilder und Dateien`}</span>
				<span className="cw-label block font-normal">{channel.keep_days ? keepSentence(channel.keep_days) : mayKeep(channel) ? t`Ansehen und einstellen, wie lange sie bleiben` : t`Alles, was hier geteilt wurde`}</span>
			</span>
		</button>
	);
}

/** Details for everybody, settings for whoever runs the channel. */
export function ChannelDetails({ channel, server, onClose }: { channel: CrewChannel; server: CrewServer | undefined; onClose: () => void }) {
	const { open } = useCrew();
	const owner = channel.manages;
	return (
		<>
			<SheetHeader title={channelTitle(channel)} description={t`Auf ${channel.server_name}, angelegt von ${nameOf(channel.owner_name)}`} />
			<SheetBody>
				<div className="space-y-5">
					<KeyConsent channel={channel} server={server} />
					{owner ? (
						<ChannelSettings channel={channel} onClose={onClose} />
					) : (
						<>
							{channel.topic && <p>{channel.topic}</p>}
							<p className="cw-note flex gap-2">
								<Icon name={channel.is_public ? 'globe-simple' : 'lock-simple'} className="mt-0.5 h-4 w-4" />
								{channel.is_public ? t`Offen. ${PUBLIC_NOTE}` : t`Privat. ${PRIVATE_NOTE}`}
							</p>
						</>
					)}
					<div className="border-t pt-2" style={{ borderColor: 'var(--cw-line)' }}>
						{owner && channel.kind === 'voice' && (
							<button type="button" className="cw-act" onClick={() => open({ kind: 'channel-media', channel })}>
								<Icon name="sliders-horizontal" />
								<span className="py-2 text-left">
									<span className="block">{t`Ton und Bild in Gesprächen`}</span>
									<span className="cw-label block font-normal">{limitsText(tighter(server?.media, channel.media))}</span>
								</span>
							</button>
						)}
						<FilesButton channel={channel} />
						<PicturesButton channel={channel} />
						{!channel.is_public && (
							<button type="button" className="cw-act" onClick={() => open({ kind: 'leave', channel })}>
								<Icon name="sign-out" />
								{t`Kanal verlassen`}
							</button>
						)}
						{owner && (
							<button type="button" className="cw-act" onClick={() => open({ kind: 'delete', channel })}>
								<Icon name="trash" />
								{t`Kanal löschen`}
							</button>
						)}
					</div>
				</div>
			</SheetBody>
		</>
	);
}

function ChannelSettings({ channel, onClose }: { channel: CrewChannel; onClose: () => void }) {
	const { session } = useCrew();
	const [name, setName] = useState(channel.name);
	const [topic, setTopic] = useState(channel.topic);
	const [isPublic, setPublic] = useState(channel.is_public);
	const [release, setRelease] = useState(false);
	const opening = isPublic && !channel.is_public;
	const [problem, save, busy] = useActionState(
		() =>
			attempt(async () => {
				await session.run(async (api) => {
					if (name !== channel.name || topic !== channel.topic) await api.update(channel.id, name, topic);
					if (isPublic !== channel.is_public || release) await api.setVisibility(channel.id, isPublic, release);
				});
				onClose();
			}),
		null
	);
	return (
		<form className="space-y-4" onSubmit={submitTo(save)}>
			<NameFields name={name} topic={topic} onName={setName} onTopic={setTopic} />
			<VisibilityChoice isPublic={isPublic} onChange={setPublic} />
			{isPublic && channel.knows_past !== false && (opening || channel.history_hidden) && (
				<label className="cw-choice">
					<input type="checkbox" checked={release} onChange={(event) => setRelease(event.target.checked)} />
					<span>
						<span className="block font-semibold">{t`Auch den bisherigen Verlauf freigeben`}</span>
						<span className="cw-note block">{t`Ohne Haken bleibt alles, was bis jetzt geschrieben wurde, den heutigen Mitgliedern vorbehalten.`}</span>
					</span>
				</label>
			)}
			{!isPublic && channel.is_public && <p className="cw-note">{t`Wer jetzt auf dem Server ist, bleibt im Kanal, bis du jemanden herausnimmst. Wer später kommt, sieht ihn nicht.`}</p>}
			<Problem text={problem} />
			<button type="submit" className="cw-btn w-full" data-kind="main" disabled={busy || !name.trim()}>
				{t`Speichern`}
			</button>
		</form>
	);
}

export const LEVELS: { value: NotifyLevel; title: string; note: string }[] = [
	{ value: 'all', title: t`Jede Nachricht`, note: t`In lebhaften Gesprächen höchstens eine Meldung je Minute.` },
	{ value: 'mentions', title: t`Nur Erwähnungen`, note: t`Wenn jemand @ und deinen Namen schreibt.` },
	{ value: 'none', title: t`Nichts`, note: t`Der Kanal bleibt auch in der Liste still.` }
];

/** Between two people every message is meant for the other one */
const PAIR_LEVELS: typeof LEVELS = [
	{ value: 'all', title: t`Jede Nachricht`, note: t`Und wenn jemand anruft.` },
	{ value: 'none', title: t`Nichts`, note: t`Auch keine Anrufe. Die Unterhaltung bleibt in der Liste still.` }
];

export function LevelChoice({ levels, level, onChange }: { levels: typeof LEVELS; level: NotifyLevel; onChange: (level: NotifyLevel) => void }) {
	return (
		<fieldset className="space-y-2">
			<legend className="sr-only">{t`Wann soll es klingeln?`}</legend>
			{levels.map((option) => (
				<label key={option.value} className="cw-choice">
					<input type="radio" name="notify" checked={level === option.value} onChange={() => onChange(option.value)} />
					<span>
						<span className="block font-semibold">{option.title}</span>
						<span className="cw-note block">{option.note}</span>
					</span>
				</label>
			))}
		</fieldset>
	);
}

/** Messages on this device, for all channels at once */
export function PushSheet() {
	return (
		<>
			<SheetHeader title={t`Meldungen`} description={t`Für alle Kanäle, auf diesem Gerät`} />
			<SheetBody>
				<PushHere full className="cw-push" />
				<PageLink href="/benachrichtigungen" className="cw-btn mt-3 w-full" data-kind="plain">
					{t`Ruhezeit und andere Geräte`}
				</PageLink>
			</SheetBody>
		</>
	);
}

export function Notify({ channel, onClose }: { channel: CrewChannel; onClose: () => void }) {
	const { session } = useCrew();
	const [level, setLevel] = useState(channel.notify);
	const [problem, save, busy] = useActionState(
		() =>
			attempt(async () => {
				await session.run((api) => api.setNotify(channel.id, level));
				onClose();
			}),
		null
	);
	return (
		<form className="flex min-h-0 flex-col" onSubmit={submitTo(save)}>
			<SheetHeader title={t`Benachrichtigungen`} description={t`${channelTitle(channel)}, auf allen deinen Geräten`} />
			<SheetBody>
				<LevelChoice levels={channel.kind === 'direct' ? PAIR_LEVELS : LEVELS} level={level} onChange={setLevel} />
				{level !== 'none' && <PushHere className="cw-push mt-4" />}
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

/** Asks before something that cannot be undone. */
export function Confirm({ title, text, action, onYes, onClose }: { title: string; text: string; action: string; onYes: () => Promise<unknown>; onClose: () => void }) {
	const [problem, run, busy] = useActionState(
		() =>
			attempt(async () => {
				await onYes();
				onClose();
			}),
		null
	);
	return (
		<form className="flex min-h-0 flex-col" onSubmit={submitTo(run)}>
			<SheetHeader title={title} />
			<SheetBody>
				<p className="cw-note">{text}</p>
				<div className="mt-3">
					<Problem text={problem} />
				</div>
			</SheetBody>
			<SheetFooter>
				<button type="button" className="cw-btn" data-kind="plain" onClick={onClose}>
					{t`Abbrechen`}
				</button>
				<button type="submit" className="cw-btn" data-kind="danger" disabled={busy}>
					{action}
				</button>
			</SheetFooter>
		</form>
	);
}
