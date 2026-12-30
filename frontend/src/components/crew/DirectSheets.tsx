import { t } from '@lingui/core/macro';
import { useActionState, useId, useState } from 'react';
import { crewApi } from '$lib/crew/api';
import type { CrewChannel } from '$lib/crew/types';
import { submitTo } from '$lib/react/submitTo';
import { useLoaded } from '$lib/react/useLoaded';
import { Icon } from '../ui/Icon';
import { SheetBody, SheetFooter, SheetHeader } from '../ui/BottomSheet';
import { FilesButton } from './ChannelSheets';
import { useCrew } from './context';
import { PicturesButton } from './Filter';
import { Face } from './Face';
import { NumberButton } from './Keys';
import { attempt, channelTitle, PAIR_NOTE, press, Problem } from './parts';
import { secrecyNote, useSecrecy } from './Secrecy';

/** Whom to write to: people from the own servers to choose from, everybody else by their exact name. A stranger is asked first. */
export function NewDirect({ name: given = '', onClose }: { name?: string; onClose: () => void }) {
	const { session, show } = useCrew();
	const field = useId();
	const [name, setName] = useState(given);
	/** Name of somebody who has to be asked, and what to say to them */
	const [stranger, setStranger] = useState(given);
	const [words, setWords] = useState('');
	const [asked, setAsked] = useState('');
	const { data, error } = useLoaded('people', () => crewApi.people());
	const wanted = name.trim().replace(/^@/, '').toLowerCase();
	const found = (data ?? []).filter((p) => p.username.toLowerCase().includes(wanted));
	const [problem, start, busy] = useActionState(
		(_: string | null, { username, body }: { username: string; body?: string }) =>
			attempt(async () => {
				const answer = await session.run((api) => api.openDirect(username, body));
				if (answer.id) {
					onClose();
					show(answer.id);
				} else if (answer.asked) setAsked(username);
				else setStranger(username);
			}),
		null
	);
	const begin = (username: string) => press(() => start({ username }));

	if (asked) {
		return (
			<>
				<SheetHeader title={t`Anfrage ist unterwegs`} />
				<SheetBody>
					<p className="cw-note" role="status">{t`Gibt es ein Konto „${asked}“, das Crew nutzen darf, liest es jetzt deine Zeilen. Nimmt es an, steht die Unterhaltung in deiner Liste. Eine Absage bekommst du nicht mitgeteilt.`}</p>
				</SheetBody>
				<SheetFooter>
					<button type="button" className="cw-btn" data-kind="main" onClick={onClose}>
						{t`Fertig`}
					</button>
				</SheetFooter>
			</>
		);
	}
	if (stranger) {
		return (
			<form className="flex min-h-0 flex-col" onSubmit={submitTo(() => start({ username: stranger, body: words }))}>
				<SheetHeader title={t`Anfrage an ${stranger}`} description={t`Ihr habt keinen gemeinsamen Server und euch noch nie geschrieben. Stell dich deshalb kurz vor.`} />
				<SheetBody>
					<label className="block">
						<span className="cw-label mb-1.5 block">{t`Deine Zeilen`}</span>
						<textarea className="cw-input min-h-28 resize-y py-2.5" value={words} maxLength={500} required placeholder={t`Hallo, hier ist …`} onChange={(event) => setWords(event.target.value)} />
					</label>
					<p className="cw-note mt-2">{t`Bis die andere Seite annimmt, geht nur diese eine Nachricht.`}</p>
					<div className="mt-2">
						<Problem text={problem} />
					</div>
				</SheetBody>
				<SheetFooter>
					<button type="button" className="cw-btn" data-kind="plain" onClick={() => setStranger('')}>
						{t`Zurück`}
					</button>
					<button type="submit" className="cw-btn" data-kind="main" disabled={busy || !words.trim()}>
						{t`Anfrage schicken`}
					</button>
				</SheetFooter>
			</form>
		);
	}
	return (
		<form className="flex min-h-0 flex-col" onSubmit={submitTo(() => start({ username: name.trim().replace(/^@/, '') }))}>
			<SheetHeader title={t`Direktnachricht`} description={PAIR_NOTE} />
			<SheetBody>
				<div>
					<label className="cw-label mb-1.5 block" htmlFor={field}>
						{t`An wen?`}
					</label>
					<span className="flex gap-2">
						<input
							id={field}
							className="cw-input min-w-0 flex-1"
							value={name}
							placeholder={t`Benutzername`}
							autoCapitalize="none"
							autoComplete="off"
							autoCorrect="off"
							spellCheck={false}
							onChange={(event) => setName(event.target.value)}
						/>
						<button type="submit" className="cw-btn" data-kind="main" disabled={busy || !wanted}>
							{t`Schreiben`}
						</button>
					</span>
				</div>
				<div className="mt-2">
					<Problem text={problem ?? error} />
				</div>
				{found.length > 0 && (
					<>
						<p className="cw-label pb-1 pt-4">{t`Von deinen Servern`}</p>
						<ul>
							{found.map((person) => (
								<li key={person.user_id}>
									<button type="button" className="cw-act" disabled={busy} onClick={() => begin(person.username)}>
										<Face id={person.user_id} name={person.username} size={32} />
										<span className="min-w-0 truncate">{person.username}</span>
									</button>
								</li>
							))}
						</ul>
					</>
				)}
				{data && found.length === 0 && (
					<p className="cw-note pt-4">{data.length === 0 ? t`Du bist noch mit niemandem auf einem Server. Mit dem genauen Benutzernamen geht es trotzdem.` : t`Niemand von deinen Servern heißt so. Mit dem genauen Benutzernamen geht es trotzdem.`}</p>
				)}
			</SheetBody>
		</form>
	);
}

/** `memories`: notes from the time when agents could still be asked here */
export function DirectDetails({ channel, memories, onShut }: { channel: CrewChannel; memories: number; onShut: () => void }) {
	const { session, call, blocked, open } = useCrew();
	const secrecy = useSecrecy(channel);
	const [problem, shut, busy] = useActionState(
		() =>
			attempt(async () => {
				if (call.getView().channel === channel.id) call.leave();
				await session.run((api) => api.closeDirect(channel.id));
				onShut();
			}),
		null
	);
	return (
		<>
			<SheetHeader title={channelTitle(channel)} description={t`Direktnachricht`} />
			<SheetBody>
				<p className="cw-note flex gap-2">
					<Icon name="lock-simple" className="mt-0.5 h-4 w-4" />
					{secrecyNote(channel, secrecy)}
				</p>
				<div className="mt-4 border-t pt-2" style={{ borderColor: 'var(--cw-line)' }}>
					<FilesButton channel={channel} />
					<PicturesButton channel={channel} />
					{channel.peer_id && <NumberButton channel={channel} />}
					<button type="button" className="cw-act" onClick={() => open({ kind: 'notify', channel })}>
						<Icon name={channel.notify === 'none' ? 'bell-slash' : 'bell'} />
						{t`Benachrichtigungen`}
					</button>
					{memories > 0 && (
						<button type="button" className="cw-act" onClick={() => open({ kind: 'memory', channel })}>
							<Icon name="brain" />
							{t`Gedächtnis`}
						</button>
					)}
					<button type="button" className="cw-act" disabled={busy} onClick={() => press(shut)}>
						<Icon name="x" />
						<span className="py-2 text-left">
							<span className="block">{t`Unterhaltung schließen`}</span>
							<span className="cw-label block font-normal">{t`Sie verschwindet aus deiner Liste, bis wieder jemand schreibt. Der Verlauf bleibt.`}</span>
						</span>
					</button>
				</div>
				<Problem text={problem} />
				{channel.peer_id && channel.name && (
					<button type="button" className="cw-act" onClick={() => open({ kind: 'report', subject: { kind: 'person', person: { id: channel.peer_id!, name: channel.name } } })}>
						<Icon name="flag" />
						{t`${channelTitle(channel)} melden`}
					</button>
				)}
				{channel.peer_id && !blocked.has(channel.peer_id) && (
					<button type="button" className="cw-act" onClick={() => open({ kind: 'block', user: { id: channel.peer_id!, name: channel.name } })}>
						<Icon name="prohibit" />
						{t`${channelTitle(channel)} blockieren`}
					</button>
				)}
			</SheetBody>
		</>
	);
}
