import { t } from '@lingui/core/macro';
import { useState } from 'react';
import type { Secrecy } from '$lib/crew/sealer';
import type { CrewChannel, Lock } from '$lib/crew/types';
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
	locked: () => t`Verschlüsselt, Schlüssel fehlen hier`,
	changed: () => t`Neue Schlüssel`,
	withheld: () => t`Schlüssel nicht erreichbar`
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
	if (state === 'waiting') return t`${PAIR_NOTE} ${channelTitle(channel)} hat noch keine Schlüssel eingerichtet. Danach verschlüsselt ihr von selbst.`;
	if (!channel.sealed && state !== 'on') return PAIR_NOTE;
	return t`Was ihr euch schickt, ist Ende-zu-Ende-verschlüsselt: Texte, Bilder, Dateien, Sprachnachrichten und Reaktionen. Nur ihr zwei könnt es öffnen, der Betreiber nur eine Nachricht, die einer von euch meldet. Er sieht, wann ihr euch schreibt und wie groß etwas ist.`;
}

/** Whether somebody can write there right now */
export const isShut = (state: Secrecy | null): state is 'locked' | 'changed' | 'withheld' => state === 'locked' || state === 'changed' || state === 'withheld';

/** Stands in place of the text field: nothing goes out before this is settled. */
export function ShutPanel({ channel, state }: { channel: CrewChannel; state: 'locked' | 'changed' | 'withheld' }) {
	const { open, keyring } = useCrew();
	const name = channelTitle(channel);
	const { text, action, onClick } = {
		locked: { text: t`Eure Nachrichten sind verschlüsselt. Dieses Gerät braucht erst deine Schlüssel.`, action: t`Schlüssel öffnen`, onClick: () => open({ kind: 'keys' }) },
		changed: {
			text: t`${name} hat neue Schlüssel. Das passiert zum Beispiel mit einem neuen Handy, es kann aber auch jemand dazwischensitzen. Sieh es dir an, bevor du weiterschreibst.`,
			action: t`Ansehen`,
			onClick: () => open({ kind: 'safety-number', channel })
		},
		withheld: { text: t`Der Server nennt gerade keine Schlüssel von ${name}, obwohl es welche gibt. Unverschlüsselt schicken wir nichts.`, action: t`Nochmal versuchen`, onClick: () => void keyring.refresh() }
	}[state];
	return (
		<div className="flex flex-wrap items-center gap-3 border-t px-4 pt-3" style={{ borderColor: 'var(--cw-line)', paddingBottom: 'calc(0.75rem + env(safe-area-inset-bottom))' }} role="region" aria-label={t`Verschlüsselung`}>
			<p className="cw-note min-w-[12rem] flex-1">{text}</p>
			<button type="button" className="cw-btn" data-kind="main" onClick={onClick}>
				{action}
			</button>
		</div>
	);
}

const askedKey = (userId: string) => `crew_keys_asked:${userId}`;

function wasAsked(userId: string): boolean {
	try {
		return localStorage.getItem(askedKey(userId)) !== null;
	} catch {
		return false;
	}
}

/** Whether to say above the text field that conversations can be encrypted. Only until somebody has said no once, it stays in the list of messages. */
export function useKeysOffer(state: Secrecy | null): (() => void) | null {
	const { me } = useCrew();
	const [gone, setGone] = useState(() => wasAsked(me.id));
	if (gone || state !== 'none') return null;
	return () => {
		setGone(true);
		try {
			localStorage.setItem(askedKey(me.id), '1');
		} catch {
			// Then it comes back with the next visit
		}
	};
}

export function KeysOffer({ onGone }: { onGone: () => void }) {
	const { open } = useCrew();
	return (
		<div className="cw-offer" role="region" aria-label={t`Verschlüsselung`}>
			<Icon name="lock-simple" className="h-5 w-5 shrink-0" />
			<p>
				<strong>{t`Nur ihr zwei könnt mitlesen`}</strong>
				<span>{t`Sobald ihr beide Schlüssel eingerichtet habt.`}</span>
			</p>
			<button type="button" className="cw-btn" data-kind="plain" onClick={() => open({ kind: 'keys' })}>
				{t`Einrichten`}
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
		old: t`Mit früheren Schlüsseln verschlüsselt, die dieses Gerät nicht hat.`,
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

/** Below something that may not be from whom it says. `exposed`: readable, where only encrypted texts should come. `extra`: an attachment the text says nothing about. */
export function Doubt({ author, what }: { author: string; what: 'exposed' | 'extra' | 'unsure' }) {
	const text = {
		exposed: t`Kam unverschlüsselt an. Vielleicht hat das nicht ${nameOf(author)} geschrieben.`,
		extra: t`Ein Anhang kam unverschlüsselt an. Vielleicht ist er nicht von ${nameOf(author)}.`,
		unsure: t`Mit neuen Schlüsseln geschrieben, die du noch nicht angesehen hast.`
	}[what];
	return (
		<p className="flex gap-1.5 text-sm font-semibold" style={{ color: 'var(--cw-hot)' }} role="note">
			<Icon name="warning" className="mt-0.5 h-4 w-4 shrink-0" />
			{text}
		</p>
	);
}
