import { t } from '@lingui/core/macro';
import { useActionState, useEffect, useId, useState, type ReactNode } from 'react';
import { CrewError, problemOf } from '$lib/crew/api';
import { safetyNumber, WrongCode } from '$lib/crew/identity';
import { NoCode, NoPass, type KeyringView, type PeerKeys } from '$lib/crew/keyring';
import type { CrewChannel } from '$lib/crew/types';
import { submitTo } from '$lib/react/submitTo';
import { useLoaded } from '$lib/react/useLoaded';
import { SheetBody, SheetFooter, SheetHeader } from '../ui/BottomSheet';
import { Icon } from '../ui/Icon';
import { useCrew, useKeyring } from './context';
import { channelTitle, press, Problem } from './parts';

/** What went wrong with keys, as a sentence. A code that does not fit is something else than a server that does not answer. */
function keyProblem(error: unknown): string {
	if (error instanceof NoCode) return t`Das ist keiner der beiden Codes. Der zum Wiederherstellen beginnt mit CREW, der für ein neues Gerät hat drei Viererblöcke.`;
	if (error instanceof WrongCode) return t`Der Code passt nicht. Vergleich ihn noch einmal Zeichen für Zeichen.`;
	if (error instanceof NoPass) return t`Dieser Code gilt nicht oder nicht mehr. Lass dir auf dem anderen Gerät einen neuen zeigen.`;
	if (error instanceof CrewError || error instanceof TypeError) return problemOf(error);
	// Encrypting reports its errors in the same way as a browser that refuses to store something
	if (error instanceof DOMException && error.name !== 'OperationError') return t`Hier lassen sich keine Schlüssel ablegen. In einem privaten Fenster geht das nicht.`;
	return t`Die Schlüssel auf dem Server sind beschädigt oder wurden verändert.`;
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

const STATUS: Record<KeyringView['status'], string> = {
	off: '',
	loading: t`Wird geladen…`,
	failed: t`Gerade nicht zu erreichen`,
	none: t`Noch nicht eingerichtet`,
	locked: t`Auf diesem Gerät noch nicht geöffnet`,
	replaced: t`Auf diesem Gerät noch nicht geöffnet`,
	ready: t`Eingerichtet`
};

/** In the list of messages, for those who may already use it */
export function KeysEntry() {
	const { open } = useCrew();
	const { status } = useKeyring();
	if (status === 'off') return null;
	return (
		<button type="button" className="cw-item mt-2" onClick={() => open({ kind: 'keys' })}>
			<Icon name="key" className="h-4 w-4" />
			<span className="min-w-0 flex-1 text-left">
				<span className="block">{t`Verschlüsselung`}</span>
				<span className="cw-label block font-normal">{STATUS[status]}</span>
			</span>
		</button>
	);
}

/** Nobody but the one who has built it has checked it so far */
const NOT_YET = t`Im Aufbau: Verschlüsselt wird, sobald ihr beide Schlüssel habt. Von außen geprüft hat das noch niemand.`;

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

type Step = 'overview' | 'set-up' | 'begin-anew' | 'new-code' | 'add-device';

export function KeysSheet({ onClose }: { onClose: () => void }) {
	const { keyring } = useCrew();
	const { status, draft, error } = useKeyring();
	const [step, setStep] = useState<Step>('overview');
	const back = () => {
		keyring.drop();
		setStep('overview');
	};
	const title = t`Verschlüsselung`;
	if (step === 'set-up' || step === 'begin-anew' || step === 'new-code') return <NewCode key={step} step={step} code={draft?.code} onBack={back} onDone={() => setStep('overview')} />;
	if (step === 'add-device') return <AddDevice onBack={() => setStep('overview')} />;
	if (status === 'locked' || status === 'replaced') return <Unlock replaced={status === 'replaced'} onAnew={() => setStep('begin-anew')} />;
	if (status === 'none') {
		return (
			<>
				<SheetHeader title={title} description={t`Für Unterhaltungen zu zweit`} />
				<SheetBody>
					<Notice>{NOT_YET}</Notice>
					<ul className="cw-points mt-4">
						<li>{t`Dein Gerät macht dafür einen eigenen Schlüssel. Was ihr euch schreibt, könnt dann nur ihr zwei lesen, auch der Betreiber nicht.`}</li>
						<li>{t`Du bekommst einen Wiederherstellungscode. Schreib ihn auf: Ohne ihn und ohne ein Gerät, das schon dabei ist, kommt niemand mehr an den Verlauf, auch wir nicht.`}</li>
						<li>{t`Dein Passwort für Fulmio ersetzt den Code nicht. Das bekommt der Server zu sehen, den Code nie. Gefragt wirst du danach, damit niemand anderes an deinem Konto Schlüssel anlegt.`}</li>
						<li>{LIMIT}</li>
					</ul>
				</SheetBody>
				<SheetFooter>
					<button type="button" className="cw-btn" data-kind="plain" onClick={onClose}>
						{t`Später`}
					</button>
					<button type="button" className="cw-btn" data-kind="main" onClick={() => setStep('set-up')}>
						{t`Einrichten`}
					</button>
				</SheetFooter>
			</>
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
			<SheetHeader title={title} description={t`Deine Schlüssel liegen auf diesem Gerät`} />
			<SheetBody>
				<Notice>{NOT_YET}</Notice>
				<div className="mt-3">
					<Choice icon="device-mobile" title={t`Gerät hinzufügen`} note={t`Zeigt einen Code, mit dem dein anderes Gerät dazukommt.`} onClick={() => setStep('add-device')} />
					<Choice icon="key" title={t`Neuer Wiederherstellungscode`} note={t`Wenn du den alten nicht mehr findest.`} onClick={() => setStep('new-code')} />
					<Choice icon="arrow-counter-clockwise" title={t`Von vorn anfangen`} note={t`Mit neuen Schlüsseln, wenn jemand an die alten oder an deinen Code gekommen ist.`} onClick={() => setStep('begin-anew')} />
				</div>
				<p className="cw-note mt-3">{LIMIT}</p>
			</SheetBody>
		</>
	);
}

function Choice({ icon, title, note, onClick }: { icon: 'device-mobile' | 'key' | 'arrow-counter-clockwise'; title: string; note: string; onClick: () => void }) {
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

const TITLES: Record<'set-up' | 'begin-anew' | 'new-code', string> = { 'set-up': t`Dein Wiederherstellungscode`, 'begin-anew': t`Von vorn anfangen`, 'new-code': t`Neuer Wiederherstellungscode` };

/** Shows a code that only counts once somebody has written it down. */
function NewCode({ step, code, onBack, onDone }: { step: keyof typeof TITLES; code: string | undefined; onBack: () => void; onDone: () => void }) {
	const { keyring } = useCrew();
	const [noted, setNoted] = useState(false);
	const [copied, setCopied] = useState(false);
	const [password, setPassword] = useState('');
	/** Before new keys somebody has to know what that costs */
	const [sure, setSure] = useState(step !== 'begin-anew');
	const [failed, prepare] = useKeyAction(() => keyring.prepare(step !== 'new-code'));
	const [problem, confirm, busy] = useKeyAction(() => keyring.confirm(password).then(onDone));
	useEffect(() => {
		if (sure) press(prepare);
	}, [sure, prepare]);

	if (!sure) {
		return (
			<>
				<SheetHeader title={TITLES[step]} />
				<SheetBody>
					<ul className="cw-points">
						<li>{t`Du bekommst neue Schlüssel und einen neuen Wiederherstellungscode.`}</li>
						<li>{t`Was mit den alten verschlüsselt wurde, kannst du danach nur noch auf Geräten lesen, auf denen sie schon liegen. Zurücknehmen lässt sich das nicht.`}</li>
						<li>{t`Alle, denen du schreibst, sehen, dass sich deine Schlüssel geändert haben.`}</li>
						<li>{t`Hast du noch ein Gerät, das dabei ist? Dann füg dieses lieber von dort aus hinzu.`}</li>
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
			<SheetHeader title={step === 'new-code' ? TITLES[step] : TITLES['set-up']} description={t`Er wird nur dieses eine Mal angezeigt`} />
			<SheetBody>
				<Problem text={failed} />
				{code ? (
					<output className="cw-code" aria-label={t`Wiederherstellungscode ${code.split('').join(' ')}`}>
						{code}
					</output>
				) : (
					!failed && <p className="cw-code cw-code-wait" role="status">{t`Schlüssel werden erzeugt…`}</p>
				)}
				<div className="mt-2 flex items-center gap-3">
					<button type="button" className="cw-btn" data-kind="plain" disabled={!code} onClick={() => void navigator.clipboard.writeText(code!).then(() => setCopied(true), () => setCopied(false))}>
						<Icon name={copied ? 'check' : 'copy'} className="h-4 w-4" />
						{copied ? t`Kopiert` : t`Kopieren`}
					</button>
				</div>
				<p className="cw-note mt-4">{t`Schreib ihn auf Papier oder leg ihn in einen Passwortmanager. Damit öffnest du deine Schlüssel auf einem neuen Gerät. Wir kennen ihn nicht und können ihn dir nicht noch einmal geben.`}</p>
				{step === 'new-code' && <p className="cw-note mt-2">{t`Der alte Code gilt danach nicht mehr. Hat ihn jemand gesehen, fang lieber von vorn an: Die Schlüssel selbst bleiben hier dieselben.`}</p>}
				<label className="cw-choice mt-4 items-center">
					<input type="checkbox" checked={noted} disabled={!code} onChange={(event) => setNoted(event.target.checked)} />
					<span className="font-semibold">{t`Ich habe den Code notiert`}</span>
				</label>
				<Password value={password} onChange={setPassword} />
				<div className="mt-3">
					<Problem text={problem} />
				</div>
			</SheetBody>
			<SheetFooter>
				<button type="button" className="cw-btn" data-kind="plain" onClick={onBack}>
					{t`Zurück`}
				</button>
				<button type="submit" className="cw-btn" data-kind="main" disabled={busy || !code || !noted || !password}>
					{t`Fertig`}
				</button>
			</SheetFooter>
		</form>
	);
}

/** This device has none of the keys yet, or old ones. */
function Unlock({ replaced, onAnew }: { replaced: boolean; onAnew: () => void }) {
	const { keyring } = useCrew();
	const field = useId();
	const [code, setCode] = useState('');
	const [problem, open, busy] = useKeyAction(() => keyring.open(code));
	return (
		<form className="flex min-h-0 flex-col" onSubmit={submitTo(() => open())}>
			<SheetHeader title={t`Schlüssel öffnen`} description={replaced ? t`Auf einem anderen Gerät hast du neue Schlüssel angelegt` : t`Dieses Gerät hat deine Schlüssel noch nicht`} />
			<SheetBody>
				<label className="cw-label mb-1.5 block" htmlFor={field}>
					{t`Einer der beiden Codes`}
				</label>
				<input
					id={field}
					className="cw-input cw-code-input w-full"
					value={code}
					autoCapitalize="characters"
					autoComplete="off"
					autoCorrect="off"
					spellCheck={false}
					onChange={(event) => setCode(event.target.value)}
				/>
				<div className="mt-3">
					<Problem text={problem} />
				</div>
				<ul className="cw-points mt-4">
					<li>{t`Von einem Gerät, das schon dabei ist: dort Crew öffnen, „Nachrichten“, „Verschlüsselung“, „Gerät hinzufügen“. Es zeigt einen Code mit drei Viererblöcken.`}</li>
					<li>{t`Oder dein Wiederherstellungscode, er beginnt mit CREW.`}</li>
				</ul>
				<button type="button" className="cw-link mt-4 text-sm" onClick={onAnew}>
					{t`Ich habe keinen von beiden`}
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

/** Counts down, a code that is about to end must not be a surprise. */
function useLeft(until: number | undefined): string {
	const [now, setNow] = useState(() => Date.now());
	useEffect(() => {
		if (until === undefined) return;
		const timer = setInterval(() => setNow(Date.now()), 1000);
		return () => clearInterval(timer);
	}, [until]);
	const seconds = Math.max(0, Math.floor(((until ?? now) - now) / 1000));
	return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

function AddDevice({ onBack }: { onBack: () => void }) {
	const { keyring } = useCrew();
	const { pass, passUsed } = useKeyring();
	const [problem, add, busy] = useKeyAction(() => keyring.addDevice());
	const left = useLeft(pass?.until);
	useEffect(() => {
		if (!keyring.getView().pass) press(add);
		// The code is for this moment: whoever looks away from it has either used it or does not want it
		return () => {
			if (keyring.getView().pass) void keyring.endPass().catch(() => {});
		};
	}, [keyring, add]);
	return (
		<>
			<SheetHeader title={t`Gerät hinzufügen`} description={passUsed ? undefined : t`Der Code gilt einmal und nur, solange er hier steht`} />
			<SheetBody>
				<Problem text={problem} />
				{passUsed ? (
					<>
						<p className="flex items-center gap-2 font-semibold" role="status">
							<Icon name="check-circle" duotone className="h-6 w-6" />
							{t`Dein anderes Gerät ist dabei`}
						</p>
						<p className="cw-note mt-2">{t`Warst du das nicht? Dann ändere dein Passwort und fang danach mit neuen Schlüsseln von vorn an.`}</p>
					</>
				) : pass ? (
					<>
						<output className="cw-code" aria-label={t`Code ${pass.code.split('').join(' ')}`}>
							{pass.code}
						</output>
						<p className="cw-label mt-2 text-center">{t`Gilt noch ${left}`}</p>
						<ol className="cw-points mt-4">
							<li>{t`Melde dich auf dem neuen Gerät bei Fulmio an.`}</li>
							<li>{t`Öffne dort Crew, „Nachrichten“ und „Verschlüsselung“.`}</li>
							<li>{t`Gib diesen Code ein. Zeig ihn sonst niemandem.`}</li>
						</ol>
					</>
				) : (
					!problem && <p className="cw-code cw-code-wait" role="status">{busy ? t`Code wird erzeugt…` : t`Der Code ist abgelaufen`}</p>
				)}
			</SheetBody>
			<SheetFooter>
				{!pass && !busy && !passUsed && (
					<button type="button" className="cw-btn" data-kind="plain" onClick={() => press(add)}>
						{t`Neuer Code`}
					</button>
				)}
				<button type="button" className="cw-btn" data-kind={passUsed ? 'main' : 'plain'} onClick={onBack}>
					{passUsed ? t`Fertig` : t`Zurück`}
				</button>
			</SheetFooter>
		</>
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
						<p className="cw-note">{t`Dafür brauchst du zuerst deine eigenen Schlüssel auf diesem Gerät.`}</p>
						<button type="button" className="cw-btn mt-4" data-kind="main" onClick={() => open({ kind: 'keys' })}>
							{t`Zur Verschlüsselung`}
						</button>
					</>
				)}
				{ready && !data && !error && (
					<p className="cw-note" role="status">
						{t`Wird geladen…`}
					</p>
				)}
				{ready && peer?.state === 'missing' && <p className="cw-note">{t`${name} hat noch keine Schlüssel. Sobald sie da sind, steht hier eure gemeinsame Nummer.`}</p>}
				{ready && data && peer && peer.state !== 'missing' && (
					<>
						{peer.state === 'changed' && (
							<Notice>{t`${name} hat neue Schlüssel. Das passiert, wenn jemand von vorn anfängt, zum Beispiel ohne Code auf einem neuen Handy. Es kann auch heißen, dass sich jemand dazwischenschaltet. Frag am besten auf einem anderen Weg nach.`}</Notice>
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
							{t`Verstanden`}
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
