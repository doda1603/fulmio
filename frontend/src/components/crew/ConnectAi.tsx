import { Trans } from '@lingui/react/macro';
import { t } from '@lingui/core/macro';
import { useActionState, useState } from 'react';
import { readEnvironment } from '$lib/push/way';
import { needsCode, serverAiApi, signInUrl, type SignIn } from '$lib/crew/serverAi';
import type { CrewServer } from '$lib/crew/types';
import { shareInFlight } from '$lib/inFlight';
import { submitTo } from '$lib/react/submitTo';
import { useLoaded } from '$lib/react/useLoaded';
import { SheetBody, SheetFooter, SheetHeader } from '../ui/BottomSheet';
import { Icon } from '../ui/Icon';
import { useCall, useCrew } from './context';
import { attempt, focusWithMouse, press, Problem } from './parts';

type Way = 'code' | 'key';

/** Leaves a key of OpenRouter for a server: with a click there and back, with a code, or typed in by hand. */
export function ConnectAi({ server, onDone }: { server: CrewServer; onDone: () => void }) {
	const { channel: talking } = useCall();
	const roundabout = needsCode(readEnvironment(), !!talking);
	const [way, setWay] = useState<Way | null>(null);
	const [begun, setBegun] = useState<SignIn | null>(null);
	const [problem, begin, busy] = useActionState(
		(_: string | null, code: boolean) =>
			attempt(async () => {
				const signIn = await serverAiApi.begin(server.id);
				if (code) {
					setBegun(signIn);
					setWay('code');
				} else location.assign(signInUrl(signIn, location.origin));
			}),
		null
	);
	return (
		<div className="space-y-3">
			{way === 'code' && begun ? (
				<CodeForm signIn={begun} onDone={onDone} />
			) : way === 'key' ? (
				<KeyForm server={server} onDone={onDone} />
			) : (
				<button type="button" className="cw-btn w-full" data-kind="main" disabled={busy} onClick={() => press(() => begin(roundabout))}>
					{busy ? t`Einen Moment…` : t`Mit OpenRouter verbinden`}
				</button>
			)}
			<Problem text={problem} />
			<div className="flex flex-wrap justify-center gap-x-5 gap-y-1">
				{way && (
					<button type="button" className="cw-link" onClick={() => setWay(null)}>
						{t`Zurück`}
					</button>
				)}
				{!way && !roundabout && (
					<button type="button" className="cw-link" disabled={busy} onClick={() => press(() => begin(true))}>
						{t`Mit Code statt Weiterleitung`}
					</button>
				)}
				{way !== 'key' && (
					<button type="button" className="cw-link" onClick={() => setWay('key')}>
						{t`Ich habe schon einen Schlüssel`}
					</button>
				)}
			</div>
		</div>
	);
}

function CodeForm({ signIn, onDone }: { signIn: SignIn; onDone: () => void }) {
	const { session } = useCrew();
	const [code, setCode] = useState('');
	const [problem, finish, busy] = useActionState(
		() =>
			attempt(async () => {
				await session.run(() => serverAiApi.finish(signIn.state, code));
				onDone();
			}),
		null
	);
	return (
		<form className="space-y-3" onSubmit={submitTo(finish)}>
			<p className="cw-note">{t`Bestätige auf der Seite von OpenRouter. Sie zeigt dir danach einen Code, den fügst du hier ein. Er gilt zehn Minuten.`}</p>
			<a className="cw-btn w-full" data-kind="plain" href={signInUrl(signIn, null)} target="_blank" rel="noopener noreferrer">
				{t`OpenRouter öffnen`}
				<Icon name="arrow-square-out" className="h-4 w-4" />
			</a>
			<label className="block">
				<span className="cw-label mb-1.5 block">{t`Code von OpenRouter`}</span>
				<input className="cw-input" value={code} autoCapitalize="none" autoComplete="off" autoCorrect="off" spellCheck={false} onChange={(event) => setCode(event.target.value)} />
			</label>
			<Problem text={problem} />
			<button type="submit" className="cw-btn w-full" data-kind="main" disabled={busy || !code.trim()}>
				{busy ? t`Wird verbunden…` : t`Verbinden`}
			</button>
		</form>
	);
}

function KeyForm({ server, onDone }: { server: CrewServer; onDone: () => void }) {
	const { session } = useCrew();
	const [key, setKey] = useState('');
	const [problem, save, busy] = useActionState(
		() =>
			attempt(async () => {
				await session.run(() => serverAiApi.setKey(server.id, key));
				setKey('');
				onDone();
			}),
		null
	);
	return (
		<form className="space-y-3" onSubmit={submitTo(save)}>
			<label className="block">
				<span className="cw-label mb-1.5 block">{t`API-Schlüssel von OpenRouter`}</span>
				{/* No password field: browsers would offer to keep it as one for this page */}
				<input
					className="cw-input cw-secret"
					ref={focusWithMouse}
					value={key}
					placeholder="sk-or-v1-…"
					autoCapitalize="none"
					autoComplete="off"
					autoCorrect="off"
					spellCheck={false}
					onChange={(event) => setKey(event.target.value)}
				/>
			</label>
			<p className="cw-note">
				<Trans>
					Einen neuen legst du bei OpenRouter unter{' '}
					<a className="underline" href="https://openrouter.ai/settings/keys" target="_blank" rel="noopener noreferrer">
						Keys
					</a>{' '}
					an. Gib ihm dort ein Limit.
				</Trans>
			</p>
			<Problem text={problem} />
			<button type="submit" className="cw-btn w-full" data-kind="main" disabled={busy || !key.trim()}>
				{busy ? t`Wird geprüft…` : t`Prüfen und verbinden`}
			</button>
		</form>
	);
}

/** What OpenRouter has sent back in the address */
export interface Returned {
	code: string | null;
	state: string | null;
}

/** Somebody comes back from OpenRouter. The code works only once, so it is asked for once and leaves the address at once. */
export function FinishAi({ code, state, onDone }: Returned & { onDone: (serverId: string | null) => void }) {
	const { session } = useCrew();
	const { data, error } = useLoaded(
		state ?? '',
		() =>
			shareInFlight(`crew-sign-in:${state}`, async () => {
				history.replaceState(history.state, '', '/crew');
				return code && state ? session.run(() => serverAiApi.finish(state, code)) : null;
			}),
		t`Das Verbinden hat nicht geklappt.`
	);
	const denied = !code || !state;
	const title = denied ? t`Nicht verbunden` : data ? t`Verbunden` : error ? t`Nicht verbunden` : t`Wird verbunden…`;
	return (
		<>
			<SheetHeader title={title} />
			<SheetBody>
				<div role="status">
					{denied && <p>{t`OpenRouter hat keine Zustimmung mitgeschickt. Es hat sich nichts geändert.`}</p>}
					{!denied && !data && !error && <p className="cw-note">{t`Einen Moment, der Schlüssel wird geholt und verschlüsselt abgelegt.`}</p>}
					{data && <p>{t`Die Agenten auf deinem Server laufen ab jetzt über dein OpenRouter-Konto. Als Nächstes suchst du aus, wie stark sie sein sollen.`}</p>}
				</div>
				<Problem text={denied ? null : error} />
			</SheetBody>
			<SheetFooter>
				<button type="button" className="cw-btn" data-kind="main" disabled={!denied && !data && !error} onClick={() => onDone(data)}>
					{data ? t`Weiter` : t`Schließen`}
				</button>
			</SheetFooter>
		</>
	);
}
