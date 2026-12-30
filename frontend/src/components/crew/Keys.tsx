import { t } from '@lingui/core/macro';
import { useActionState, useState, type ReactNode } from 'react';
import { OldCode, WrongCode } from '$lib/account/accountKeys';
import { accountKeys } from '$lib/account/here';
import { currentUser } from '$lib/authService';
import { CrewError, problemOf } from '$lib/crew/api';
import { safetyNumber } from '$lib/crew/identity';
import type { KeyringView, PeerKeys } from '$lib/crew/keyring';
import type { CrewChannel } from '$lib/crew/types';
import { mayUse } from '$lib/moduleAccess';
import { submitTo } from '$lib/react/submitTo';
import { useLoaded } from '$lib/react/useLoaded';
import { useStore } from '$lib/react/useStore';
import { SheetBody, SheetFooter, SheetHeader } from '../ui/BottomSheet';
import { Icon } from '../ui/Icon';
import { useCrew, useKeyring } from './context';
import { channelTitle, press, Problem } from './parts';

/** What went wrong, as a sentence. A code that does not fit is something else than a server that does not answer. */
function keyProblem(error: unknown): string {
	if (error instanceof OldCode) return t`Dieser Code ist von früher. Er rettet dein Konto, öffnet aber keine Nachrichten. Gesucht ist einer, der mit FULMIO beginnt.`;
	if (error instanceof WrongCode) return t`Der Code passt nicht. Vergleich ihn noch einmal Zeichen für Zeichen.`;
	if (error instanceof CrewError || error instanceof TypeError) return problemOf(error);
	// Encrypting reports its errors in the same way as a browser that refuses to store something
	if (error instanceof DOMException && error.name !== 'OperationError') return t`Hier lässt sich nichts ablegen. In einem privaten Fenster geht das nicht.`;
	// The server has said it itself, for example that the password is wrong
	if (error instanceof Error && !(error instanceof DOMException) && error.message) return error.message;
	return t`Das hat nicht geklappt. Bitte versuch es noch einmal.`;
}

/** Runs one after the other, gives back what went wrong and whether it still runs. */
function useKeyAction<T = void>(act: (input: T) => Promise<unknown>) {
	return useActionState(
		(_: string | null, input: T) =>
			act(input).then(
				() => null,
				(error) => keyProblem(error)
			),
		null
	);
}

/** Where it stands, for the entry that leads here */
export function keysNote({ status, loose, coded }: KeyringView): string {
	if (status === 'loading') return t`Wird geladen…`;
	if (status === 'failed') return t`Gerade nicht zu erreichen`;
	if (status === 'none' || status === 'locked' || loose) return t`Braucht einmal dein Passwort`;
	return coded ? t`Eingeschaltet` : t`Eingeschaltet, Recovery-Code fehlt`;
}

/** Nobody but the one who has built it has checked it so far */
const NOT_YET = t`Im Aufbau: Von außen geprüft hat das noch niemand.`;

/** What it cannot do has to stand next to what it can. */
const LIMIT = t`Eine Grenze bleibt: Im Browser kommt auch das Programm vom Server. Wer ihn übernimmt, könnte es verändern. In den Apps liegt es im Paket.`;

function Notice({ children }: { children: ReactNode }) {
	return (
		<p className="cw-problem flex gap-2">
			<Icon name="warning" className="mt-0.5 h-4 w-4 shrink-0" />
			<span>{children}</span>
		</p>
	);
}

/** Signing in goes by the name */
function useWho() {
	const { me } = useCrew();
	return { id: me.id, username: me.name };
}

type Step = 'overview' | 'code' | 'begin-anew' | 'new-code';

/** Most people never see this: signing in brings everything. It is for whoever was signed in before, and for what goes wrong. */
export function KeysSheet({ code, onClose }: { code: boolean; onClose: () => void }) {
	const { keyring } = useCrew();
	const { status, loose, coded, error } = useKeyring();
	const [step, setStep] = useState<Step>(code ? 'new-code' : 'overview');
	/** What was right in the first step. Nobody has to type it twice. */
	const [password, setPassword] = useState('');
	const title = t`Verschlüsselung`;
	const back = () => {
		setPassword('');
		setStep('overview');
	};
	if (step === 'code') return <CodeStep password={password} onDone={back} onAnew={() => setStep('begin-anew')} />;
	if (step === 'begin-anew' || step === 'new-code') return <NewCode key={step} anew={step === 'begin-anew'} known={password} onBack={back} onDone={back} />;
	if (status === 'none' || status === 'locked' || loose) {
		return (
			<PasswordStep
				why={loose ? 'loose' : status === 'none' ? 'first' : 'locked'}
				onLater={onClose}
				onNext={(typed, next) => {
					setPassword(typed);
					setStep(next);
				}}
			/>
		);
	}
	if (status !== 'ready') {
		return (
			<>
				<SheetHeader title={title} />
				<SheetBody>
					{status === 'failed' ? <Problem text={keyProblem(error)} /> : <p className="cw-note" role="status">{t`Wird geladen…`}</p>}
					{status === 'failed' && (
						<button type="button" className="cw-btn mt-4" data-kind="plain" onClick={() => void keyring.refresh()}>
							{t`Nochmal versuchen`}
						</button>
					)}
				</SheetBody>
			</>
		);
	}
	return (
		<>
			<SheetHeader title={title} description={t`Für Unterhaltungen zu zweit`} />
			<SheetBody>
				<ul className="cw-points">
					<li>{t`Was ihr euch schreibt, könnt nur ihr zwei lesen, auch der Betreiber nicht.`}</li>
					<li>{t`Auf einem neuen Gerät meldest du dich einfach an. Dein Passwort öffnet auch deine Nachrichten.`}</li>
					<li>{coded ? t`Passwort vergessen? Dein Recovery-Code bringt Konto und Nachrichten zurück.` : t`Dein Recovery-Code rettet noch nicht deine Nachrichten. Lass dir einen neuen zeigen.`}</li>
				</ul>
				<div className="mt-3">
					<Choice icon="key" title={t`Neuer Recovery-Code`} note={coded ? t`Wenn du den alten nicht mehr findest.` : t`Damit du auch ohne Passwort wieder an deine Nachrichten kommst.`} onClick={() => setStep('new-code')} />
					<Choice icon="arrow-counter-clockwise" title={t`Neu anfangen`} note={t`Wenn jemand dein Passwort oder deinen Code kannte.`} onClick={() => setStep('begin-anew')} />
				</div>
				<p className="cw-note mt-3">
					{NOT_YET} {LIMIT}
				</p>
			</SheetBody>
		</>
	);
}

function Choice({ icon, title, note, onClick }: { icon: 'key' | 'arrow-counter-clockwise'; title: string; note: string; onClick: () => void }) {
	return (
		<button type="button" className="cw-act" onClick={onClick}>
			<Icon name={icon} />
			<span className="py-2 text-left">
				<span className="block">{title}</span>
				<span className="cw-label block font-normal">{note}</span>
			</span>
		</button>
	);
}

function Password({ value, onChange }: { value: string; onChange: (value: string) => void }) {
	return (
		<label className="mt-4 block">
			<span className="cw-label mb-1.5 block">{t`Dein Passwort für Fulmio`}</span>
			<input type="password" className="cw-input w-full" value={value} autoComplete="current-password" required onChange={(event) => onChange(event.target.value)} />
		</label>
	);
}

/** For whoever has been signed in since before: the password was not at hand yet. */
function PasswordStep({ why, onLater, onNext }: { why: 'first' | 'locked' | 'loose'; onLater: () => void; onNext: (password: string, step: Step) => void }) {
	const { keyring } = useCrew();
	const who = useWho();
	const first = why === 'first';
	const [password, setPassword] = useState('');
	const [problem, open, busy] = useKeyAction(async () => {
		if (!(await accountKeys.open(who, password))) return onNext(password, 'code');
		await keyring.refresh();
		// The code from before does not open anything yet. The password is at hand now, later it would have to be typed again.
		if (!keyring.getView().coded) onNext(password, 'new-code');
	});
	return (
		<form className="flex min-h-0 flex-col" onSubmit={submitTo(() => open())}>
			<SheetHeader title={{ first: t`Nur ihr zwei könnt mitlesen`, locked: t`Nachrichten öffnen`, loose: t`Nachrichten sichern` }[why]} description={t`Wir brauchen nur dieses eine Mal dein Passwort`} />
			<SheetBody>
				{first && (
					<ul className="cw-points">
						<li>{t`Was ihr euch zu zweit schreibt, wird dann verschlüsselt. Auch der Betreiber kann es nicht lesen.`}</li>
						<li>{t`Mehr musst du nicht tun. Auf anderen Geräten meldest du dich einfach an.`}</li>
					</ul>
				)}
				{why === 'loose' && <p className="cw-note">{t`Danach kannst du sie auf jedem Gerät lesen, auf dem du dich anmeldest.`}</p>}
				<Password value={password} onChange={setPassword} />
				<div className="mt-3">
					<Problem text={problem} />
				</div>
				{first && (
					<p className="cw-note mt-3">
						{NOT_YET} {LIMIT}
					</p>
				)}
			</SheetBody>
			<SheetFooter>
				<button type="button" className="cw-btn" data-kind="plain" onClick={onLater}>
					{t`Später`}
				</button>
				<button type="submit" className="cw-btn" data-kind="main" disabled={busy || !password}>
					{busy ? t`Wird geöffnet…` : first ? t`Einschalten` : why === 'loose' ? t`Sichern` : t`Öffnen`}
				</button>
			</SheetFooter>
		</form>
	);
}

/** The password is right, but somebody has set it without a device that has the key. */
function CodeStep({ password, onDone, onAnew }: { password: string; onDone: () => void; onAnew: () => void }) {
	const { keyring } = useCrew();
	const who = useWho();
	const [code, setCode] = useState('');
	const [problem, open, busy] = useKeyAction(async () => {
		await accountKeys.openWithCode(who, password, code);
		await keyring.refresh();
		onDone();
	});
	return (
		<form className="flex min-h-0 flex-col" onSubmit={submitTo(() => open())}>
			<SheetHeader title={t`Deine früheren Nachrichten`} description={t`Dein neues Passwort kennt sie noch nicht`} />
			<SheetBody>
				<label className="block">
					<span className="cw-label mb-1.5 block">{t`Dein Recovery-Code`}</span>
					<input
						className="cw-input cw-code-input w-full"
						value={code}
						placeholder="FULMIO-XXXX-XXXX-XXXX-XXXX"
						autoCapitalize="characters"
						autoComplete="off"
						autoCorrect="off"
						spellCheck={false}
						onChange={(event) => setCode(event.target.value)}
					/>
				</label>
				<div className="mt-3">
					<Problem text={problem} />
				</div>
				<p className="cw-note mt-4">{t`Kein Code zur Hand? Kannst du die Nachrichten auf einem anderen Gerät noch lesen, melde dich dort mit dem neuen Passwort an. Danach gehen sie auch hier auf.`}</p>
				<button type="button" className="cw-link mt-4 text-sm" onClick={onAnew}>
					{t`Ich habe beides nicht`}
				</button>
			</SheetBody>
			<SheetFooter>
				<button type="submit" className="cw-btn" data-kind="main" disabled={busy || !code.trim()}>
					{busy ? t`Wird geöffnet…` : t`Öffnen`}
				</button>
			</SheetFooter>
		</form>
	);
}

/** Shows a code that only counts once somebody has written it down. `anew`: with a new key as well. */
function NewCode({ anew, known, onBack, onDone }: { anew: boolean; known: string; onBack: () => void; onDone: () => void }) {
	const { keyring } = useCrew();
	const who = useWho();
	const [code] = useState(accountKeys.newCode);
	const [noted, setNoted] = useState(false);
	const [copied, setCopied] = useState(false);
	const [password, setPassword] = useState(known);
	const user = useStore(currentUser);
	/** Somebody has to know first what it costs */
	const [sure, setSure] = useState(!anew);
	const [problem, confirm, busy] = useKeyAction(async () => {
		await (anew ? accountKeys.beginAnew : accountKeys.setCode)(who, password, code);
		await keyring.refresh();
		onDone();
	});

	if (!sure) {
		return (
			<>
				<SheetHeader title={t`Neu anfangen`} />
				<SheetBody>
					<ul className="cw-points">
						<li>{t`Neue Nachrichten schreibst und liest du danach wie gewohnt.`}</li>
						<li>{t`Frühere Nachrichten bleiben auf Geräten lesbar, die sie schon öffnen können. Meldest du dich dort an, kommen sie auch hierher zurück.`}</li>
						<li>{t`Wem du schreibst, der sieht, dass du neu angefangen hast.`}</li>
						{mayUse(user, 'finance_plan') && <li>{t`Für deinen Finanzplan gilt dasselbe: Hier geht er erst wieder auf, wenn du dich an so einem Gerät anmeldest.`}</li>}
						<li>{t`Kannte jemand dein Passwort? Dann ändere es zuerst.`}</li>
					</ul>
				</SheetBody>
				<SheetFooter>
					<button type="button" className="cw-btn" data-kind="plain" onClick={onBack}>
						{t`Zurück`}
					</button>
					<button type="button" className="cw-btn" data-kind="danger" onClick={() => setSure(true)}>
						{t`Neu anfangen`}
					</button>
				</SheetFooter>
			</>
		);
	}
	return (
		<form className="flex min-h-0 flex-col" onSubmit={submitTo(() => confirm())}>
			<SheetHeader title={t`Dein neuer Recovery-Code`} description={t`Er wird nur dieses eine Mal angezeigt`} />
			<SheetBody>
				<output className="cw-code" aria-label={t`Recovery-Code ${code.split('').join(' ')}`}>
					{code}
				</output>
				<div className="mt-2 flex items-center gap-3">
					<button type="button" className="cw-btn" data-kind="plain" onClick={() => void navigator.clipboard.writeText(code).then(() => setCopied(true), () => setCopied(false))}>
						<Icon name={copied ? 'check' : 'copy'} className="h-4 w-4" />
						{copied ? t`Kopiert` : t`Kopieren`}
					</button>
				</div>
				<p className="cw-note mt-4">{t`Schreib ihn auf Papier oder leg ihn in einen Passwortmanager. Vergisst du dein Passwort, bringt er Konto und Nachrichten zurück. Der alte Code gilt dann nicht mehr.`}</p>
				<label className="cw-choice mt-4 items-center">
					<input type="checkbox" checked={noted} onChange={(event) => setNoted(event.target.checked)} />
					<span className="font-semibold">{t`Ich habe den Code notiert`}</span>
				</label>
				{!known && <Password value={password} onChange={setPassword} />}
				<div className="mt-3">
					<Problem text={problem} />
				</div>
			</SheetBody>
			<SheetFooter>
				<button type="button" className="cw-btn" data-kind="plain" onClick={onBack}>
					{t`Zurück`}
				</button>
				<button type="submit" className="cw-btn" data-kind="main" disabled={busy || !noted || !password}>
					{t`Fertig`}
				</button>
			</SheetFooter>
		</form>
	);
}

// ---- Comparing with somebody else

export function NumberButton({ channel }: { channel: CrewChannel }) {
	const { open } = useCrew();
	const { status } = useKeyring();
	if (status === 'off') return null;
	return (
		<button type="button" className="cw-act" onClick={() => open({ kind: 'safety-number', channel })}>
			<Icon name="shield-check" />
			<span className="py-2 text-left">
				<span className="block">{t`Sicherheitsnummer`}</span>
				<span className="cw-label block font-normal">{t`Damit prüft ihr, dass niemand zwischen euch sitzt.`}</span>
			</span>
		</button>
	);
}

export function SafetyNumber({ channel }: { channel: CrewChannel }) {
	const { keyring, open } = useCrew();
	const { status, news } = useKeyring();
	const name = channelTitle(channel);
	const ready = status === 'ready';
	const { data, error } = useLoaded(ready ? `${channel.id}-${news}` : '', async () => {
		const own = ready ? keyring.current() : null;
		if (!own) return null;
		const peer = await keyring.peer(channel.id, channel.name, channel.peer_id);
		return { peer, number: peer.identity ? await safetyNumber(own, peer.identity) : [] };
	});
	const peer = data?.peer;
	const [problem, accept, busy] = useKeyAction(({ peer, verified }: { peer: PeerKeys; verified: boolean }) => keyring.accept(peer, verified));
	const settle = (peer: PeerKeys, verified: boolean) => press(() => accept({ peer, verified }));
	return (
		<>
			<SheetHeader title={t`Sicherheitsnummer`} description={name} />
			<SheetBody>
				<Problem text={error ?? problem} />
				{!ready && (
					<>
						<p className="cw-note">{t`Dafür brauchen wir zuerst einmal dein Passwort.`}</p>
						<button type="button" className="cw-btn mt-4" data-kind="main" onClick={() => open({ kind: 'keys' })}>
							{t`Passwort eingeben`}
						</button>
					</>
				)}
				{ready && !data && !error && (
					<p className="cw-note" role="status">
						{t`Wird geladen…`}
					</p>
				)}
				{ready && peer?.state === 'missing' && <p className="cw-note">{t`${name} war seit der Umstellung noch nicht in Crew. Danach steht hier eure gemeinsame Nummer.`}</p>}
				{ready && data && peer && peer.state !== 'missing' && (
					<>
						{peer.state === 'changed' && (
							<Notice>{t`${name} hat Fulmio neu eingerichtet. Das passiert zum Beispiel, wenn Passwort und Code weg sind. Selten heißt es, dass sich jemand dazwischenschaltet. Frag im Zweifel auf einem anderen Weg nach.`}</Notice>
						)}
						<p className="cw-safety" aria-label={t`Sicherheitsnummer ${data.number.join(' ')}`}>
							{data.number.map((group, i) => (
								<span key={i}>{group}</span>
							))}
						</p>
						<p className="cw-note">{t`Bei ${name} muss dieselbe Nummer stehen. Vergleicht sie nebeneinander oder am Telefon, nicht hier im Chat.`}</p>
						<p className="cw-note mt-2">{t`Bis dahin verlässt sich dieses Gerät darauf, dass der Server beim ersten Mal den richtigen Schlüssel genannt hat. Auf jedem weiteren Gerät vergleicht ihr noch einmal.`}</p>
						{peer.verified && (
							<p className="mt-4 flex items-center gap-2 font-semibold" role="status">
								<Icon name="shield-check" duotone className="h-5 w-5" />
								{t`Auf diesem Gerät als gleich bestätigt`}
							</p>
						)}
					</>
				)}
			</SheetBody>
			{ready && peer && (peer.state === 'known' || peer.state === 'changed') && (
				<SheetFooter>
					{peer.state === 'changed' && (
						<button type="button" className="cw-btn" data-kind="plain" disabled={busy} onClick={() => settle(peer, false)}>
							{t`Ohne Vergleich weiterschreiben`}
						</button>
					)}
					{peer.verified ? (
						<button type="button" className="cw-btn" data-kind="plain" disabled={busy} onClick={() => settle(peer, false)}>
							{t`Bestätigung zurücknehmen`}
						</button>
					) : (
						<button type="button" className="cw-btn" data-kind="main" disabled={busy} onClick={() => settle(peer, true)}>
							{t`Die Nummern sind gleich`}
						</button>
					)}
				</SheetFooter>
			)}
		</>
	);
}
