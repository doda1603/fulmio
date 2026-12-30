import { t } from '@lingui/core/macro';
import { useState, type ReactNode } from 'react';
import type { Secrecy } from '$lib/crew/sealer';
import { dateAndClock } from '$lib/crew/time';
import type { CrewChannel, CrewMessage, Lock } from '$lib/crew/types';
import { useLoaded } from '$lib/react/useLoaded';
import { Icon } from '../ui/Icon';
import { useCrew, useKeyring } from './context';
import { nameOf } from './Face';
import { channelTitle, PAIR_NOTE } from './parts';

/** Where a conversation between two people stands with its encryption. Null as long as nobody knows. */
export function useSecrecy(channel: CrewChannel | undefined): Secrecy | null {
	const { sealer } = useCrew();
	const { status, news } = useKeyring();
	const direct = channel?.kind === 'direct' ? channel : undefined;
	const { data } = useLoaded(direct ? [direct.id, direct.peer_id, direct.sealed, status, news].join() : '', async () => direct && { id: direct.id, state: await sealer.secrecy(direct) });
	// The answer for the conversation before stays until the next one is there
	return direct && data?.id === direct.id ? data.state : null;
}

const LINES: Record<Exclude<Secrecy, 'off'>, () => string> = {
	on: () => t`Verschlüsselt`,
	none: () => t`Noch nicht verschlüsselt`,
	waiting: () => t`Noch nicht verschlüsselt`,
	locked: () => t`Verschlüsselt, braucht dein Passwort`,
	changed: () => t`Neu eingerichtet`,
	withheld: () => t`Verschlüsselung gestört`
};

/** Below the name of the other person */
export function SecrecyLine({ state }: { state: Secrecy | null }) {
	if (!state || state === 'off') return null;
	return (
		<span className="cw-label flex items-center gap-1 font-normal" data-secrecy={state}>
			<Icon name={state === 'on' ? 'lock-simple' : state === 'none' || state === 'waiting' ? 'lock-simple-open' : 'warning'} className="h-3.5 w-3.5 shrink-0" />
			<span className="truncate">{LINES[state]()}</span>
		</span>
	);
}

/** Who can read what is written here */
export function secrecyNote(channel: CrewChannel, state: Secrecy | null): string {
	if (state === 'waiting') return t`${PAIR_NOTE} Sobald ${channelTitle(channel)} sich das nächste Mal anmeldet und Crew öffnet, verschlüsselt ihr von selbst.`;
	// What this device knows counts more than what the server says of the conversation
	if (!channel.sealed && state !== 'on' && !isShut(state)) return PAIR_NOTE;
	return t`Was ihr euch schickt, ist Ende-zu-Ende-verschlüsselt: Texte, Bilder, Dateien, Sprachnachrichten und Reaktionen. Nur ihr zwei könnt es öffnen, der Betreiber nur eine Nachricht, die einer von euch meldet. Er sieht, wann ihr euch schreibt, tippt und lest, wann und wie lange ihr telefoniert, welche Nachricht eine andere beantwortet und wie groß etwas ist.`;
}

/** Whether somebody can write there right now */
export const isShut = (state: Secrecy | null): state is 'locked' | 'changed' | 'withheld' => state === 'locked' || state === 'changed' || state === 'withheld';

/** Stands in place of the text field: nothing goes out before this is settled. */
export function ShutPanel({ channel, state }: { channel: CrewChannel; state: 'locked' | 'changed' | 'withheld' }) {
	const { open, keyring } = useCrew();
	if (state === 'changed') return <NewStart channel={channel} />;
	const { text, action, onClick } = {
		locked: { text: t`Eure Nachrichten sind verschlüsselt. Gib einmal dein Passwort ein, um sie hier zu lesen.`, action: t`Passwort eingeben`, onClick: () => open({ kind: 'keys' }) },
		withheld: { text: t`Der Server verschweigt gerade, wie wir für ${channelTitle(channel)} verschlüsseln. Lesbar schicken wir nichts.`, action: t`Nochmal versuchen`, onClick: () => void keyring.refresh() }
	}[state];
	return (
		<Panel text={text}>
			<button type="button" className="cw-btn" data-kind="main" onClick={onClick}>
				{action}
			</button>
		</Panel>
	);
}

function Panel({ text, children }: { text: string; children: ReactNode }) {
	return (
		<div className="flex flex-wrap items-center gap-3 border-t px-4 pt-3" style={{ borderColor: 'var(--cw-line)', paddingBottom: 'calc(0.75rem + env(safe-area-inset-bottom))' }} role="region" aria-label={t`Verschlüsselung`}>
			<p className="cw-note min-w-[12rem] flex-1">{text}</p>
			{children}
		</div>
	);
}

/**
 * The other person has other keys than before. Mostly they have lost password and code, so one tap is enough.
 * Whoever has compared the number wanted to be sure and has to look again.
 */
function NewStart({ channel }: { channel: CrewChannel }) {
	const { open, keyring } = useCrew();
	const { news } = useKeyring();
	const name = channelTitle(channel);
	// Exactly those this is about. If others come in the meantime it is asked again.
	const { data: peer } = useLoaded(`${channel.id}-${news}`, () => keyring.peer(channel.id, channel.name, channel.peer_id));
	const look = () => open({ kind: 'safety-number', channel });
	if (peer?.compared) {
		return (
			<Panel text={t`${name} hat Fulmio neu eingerichtet. Die Sicherheitsnummer, die ihr verglichen habt, gilt nicht mehr.`}>
				<button type="button" className="cw-btn" data-kind="main" onClick={look}>
					{t`Neu vergleichen`}
				</button>
			</Panel>
		);
	}
	return (
		<Panel text={t`${name} hat Fulmio neu eingerichtet. Weiterschreiben? Kommt dir das komisch vor, frag erst kurz nach.`}>
			<button type="button" className="cw-btn" data-kind="plain" onClick={look}>
				{t`Genauer prüfen`}
			</button>
			<button type="button" className="cw-btn" data-kind="main" disabled={peer?.state !== 'changed'} onClick={() => peer && void keyring.accept(peer, false)}>
				{t`Weiterschreiben`}
			</button>
		</Panel>
	);
}

type Offer = 'password' | 'code';
/** Kept per device: whoever says no finds it with the settings of the account */
const askedKey = (userId: string, offer: Offer) => (offer === 'password' ? `crew_keys_asked:${userId}` : `crew_code_asked:${userId}`);

function wasAsked(userId: string, offer: Offer): boolean {
	try {
		return localStorage.getItem(askedKey(userId, offer)) !== null;
	} catch {
		return false;
	}
}

/**
 * What to ask for above the text field, each of it only until somebody has said no once. Who has signed in
 * since December 30, 2026 is only asked for the code, and only if the one they have opens no messages.
 */
export function useKeysOffer(state: Secrecy | null): { what: Offer; onGone: () => void } | null {
	const { me } = useCrew();
	const { status, loose, coded } = useKeyring();
	const [gone, setGone] = useState<readonly Offer[]>(() => (['password', 'code'] as const).filter((offer) => wasAsked(me.id, offer)));
	const what = state === null || state === 'off' ? null : state === 'none' || loose ? 'password' : status === 'ready' && !coded ? 'code' : null;
	if (!what || gone.includes(what)) return null;
	return {
		what,
		onGone() {
			setGone((last) => [...last, what]);
			try {
				localStorage.setItem(askedKey(me.id, what), '1');
			} catch {
				// Then it comes back with the next visit
			}
		}
	};
}

export function KeysOffer({ what, onGone }: { what: Offer; onGone: () => void }) {
	const { open } = useCrew();
	const { loose } = useKeyring();
	const password = what === 'password';
	return (
		<div className="cw-offer" role="region" aria-label={t`Verschlüsselung`}>
			<Icon name={password ? 'lock-simple' : 'key'} className="h-5 w-5 shrink-0" />
			<p>
				<strong>{!password || loose ? t`Sichere deine Nachrichten` : t`Nur ihr zwei könnt mitlesen`}</strong>
				<span>{password ? t`Dafür brauchen wir einmal dein Passwort.` : t`Mit einem neuen Recovery-Code, falls du dein Passwort vergisst.`}</span>
			</p>
			<button type="button" className="cw-btn" data-kind="plain" onClick={() => open({ kind: 'keys', code: !password })}>
				{password ? t`Eingeben` : t`Zeigen`}
			</button>
			<button type="button" className="cw-icon" aria-label={t`Nicht jetzt`} data-tip={t`Nicht jetzt`} onClick={onGone}>
				<Icon name="x" />
			</button>
		</div>
	);
}

/** In place of a text this device cannot read */
export function LockedText({ lock }: { lock: Lock }) {
	const text = {
		// How to change that stands below, in place of the text field
		device: t`Verschlüsselt, hier noch nicht lesbar`,
		old: t`Von früher, auf diesem Gerät nicht lesbar.`,
		wait: t`Verschlüsselt. Lesbar, sobald du wieder verbunden bist.`,
		broken: t`Diese Nachricht ist beschädigt oder wurde unterwegs verändert.`
	}[lock];
	return (
		<p className="cw-note flex gap-1.5 italic">
			<Icon name={lock === 'broken' ? 'warning' : 'lock-simple'} className="mt-0.5 h-4 w-4 shrink-0" />
			{text}
		</p>
	);
}

/** Next to the time: how it was encrypted, if not like everything else here. A message right below says it too. */
export function Older({ message: { readable, former } }: { message: Pick<CrewMessage, 'readable' | 'former'> }) {
	if (!readable && !former) return null;
	const text = readable ? t`Unverschlüsselt` : t`Von vor dem Neuanfang`;
	return (
		<span className="self-center" style={{ color: 'var(--cw-faint)' }} data-tip={text}>
			<Icon name={readable ? 'lock-simple-open' : 'key'} className="h-3.5 w-3.5" label={text} />
		</span>
	);
}

/** Why somebody should be careful with a message, the worst first. Null if nothing speaks against it. */
export function doubtsIn({ exposed, late, unsure, written }: CrewMessage): 'exposed' | 'late' | 'unsure' | 'written' | null {
	return exposed ? 'exposed' : late ? 'late' : unsure ? 'unsure' : written ? 'written' : null;
}

/**
 * Below something that may not be from whom it says. `exposed`: readable, where only encrypted texts should come.
 * `extra`: an attachment the text says nothing about. `late`: with keys that were replaced by then. `written`: an old one, handed out again.
 */
export function Doubt({ message, what }: { message: CrewMessage; what: 'exposed' | 'extra' | 'late' | 'unsure' | 'written' }) {
	const author = message.author_name;
	const text = {
		late: t`Mit einem alten Schlüssel geschrieben, obwohl es schon einen neuen gab. Vielleicht hat das nicht ${nameOf(author)} geschrieben.`,
		written: t`Laut dem Gerät von ${nameOf(author)} geschrieben: ${dateAndClock(message.written ?? 0)}. Vielleicht ist das eine alte Nachricht.`,
		exposed: t`Kam unverschlüsselt an. Vielleicht hat das nicht ${nameOf(author)} geschrieben.`,
		extra: t`Ein Anhang kam unverschlüsselt an. Vielleicht ist er nicht von ${nameOf(author)}.`,
		unsure: t`Geschrieben, nachdem ${nameOf(author)} Fulmio neu eingerichtet hat. Das hast du noch nicht bestätigt.`
	}[what];
	return (
		<p className="flex gap-1.5 text-sm font-semibold" style={{ color: 'var(--cw-hot)' }} role="note">
			<Icon name="warning" className="mt-0.5 h-4 w-4 shrink-0" />
			{text}
		</p>
	);
}
