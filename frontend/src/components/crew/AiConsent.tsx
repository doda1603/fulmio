import { t } from '@lingui/core/macro';
import { useActionState, useState } from 'react';
import { AI_NOTICES, giveConsent, withdrawConsent } from '$lib/aiConsent';
import { submitTo } from '$lib/react/submitTo';
import { AiNotice } from '../consent/AiNotice';
import { SheetBody, SheetFooter, SheetHeader } from '../ui/BottomSheet';
import { Icon } from '../ui/Icon';
import { useCrew, type ConsentSheet } from './context';
import { attempt, press, Problem } from './parts';

/** Asks before agents read anything of this account, and takes the yes back. */
export function AiConsent({ sheet: { then, anyway }, onClose }: { sheet: ConsentSheet; onClose: () => void }) {
	const { session, agreed } = useCrew();
	/** What it was about when it came up: after a yes it closes, it does not turn into the other one */
	const [had] = useState(agreed);
	const [problem, decide, busy] = useActionState(
		() =>
			attempt(async () => {
				await session.run(() => (had ? withdrawConsent('crew') : giveConsent('crew')));
				onClose();
				if (!had) then?.();
			}),
		null
	);
	return (
		<form className="flex min-h-0 flex-col" onSubmit={submitTo(decide)}>
			<SheetHeader title={had ? t`Agenten lesen deine Nachrichten` : AI_NOTICES.crew.question} description={had ? t`Du hast zugestimmt. Das kannst du jederzeit zurücknehmen.` : undefined} />
			<SheetBody>
				<AiNotice service="crew" intro={!had} />
				{had && <p className="cw-note mt-4">{t`Nimmst du es zurück, lassen Agenten ab der nächsten Antwort alles von dir aus. Was schon hinausgegangen ist, lässt sich nicht zurückholen.`}</p>}
				<div className="mt-3">
					<Problem text={problem} />
				</div>
			</SheetBody>
			<SheetFooter>
				<button
					type="button"
					className="cw-btn !flex-auto !px-2.5"
					data-kind="plain"
					onClick={() => {
						onClose();
						if (!had) anyway?.();
					}}
				>
					{had ? t`Schließen` : anyway ? t`Ohne Agenten` : t`Nicht zustimmen`}
				</button>
				<button type="submit" className="cw-btn !flex-auto !px-2.5" data-kind={had ? 'danger' : 'main'} disabled={busy}>
					{had ? t`Zurücknehmen` : anyway ? t`Zustimmen und senden` : t`Zustimmen`}
				</button>
			</SheetFooter>
		</form>
	);
}

/** Runs something that shows agents what this account writes or says, and asks before the first time. */
export function useAsked() {
	const { agreed, open } = useCrew();
	return (action: () => void, anyway?: () => void) => {
		if (agreed) action();
		else open({ kind: 'ai-consent', then: action, anyway });
	};
}

const askedKey = (userId: string) => `crew_ai_asked:${userId}`;

function wasAsked(userId: string): boolean {
	try {
		return localStorage.getItem(askedKey(userId)) !== null;
	} catch {
		return false;
	}
}

/** Whether to say above the text field that agents here leave out what this account writes. Only until somebody has said no once. */
export function useAiOffer(agents: number): (() => void) | null {
	const { agreed, me } = useCrew();
	const [gone, setGone] = useState(() => wasAsked(me.id));
	if (agreed || gone || agents === 0) return null;
	return () => {
		setGone(true);
		try {
			localStorage.setItem(askedKey(me.id), '1');
		} catch {
			// Then it comes back with the next visit
		}
	};
}

export function AiOffer({ onGone }: { onGone: () => void }) {
	const { open } = useCrew();
	return (
		<div className="cw-offer" role="region" aria-label={t`Agenten`}>
			<Icon name="robot" className="h-5 w-5 shrink-0" />
			<p>
				<strong>{t`Agenten lesen dich hier nicht mit`}</strong>
				<span>{t`Erst, wenn du zustimmst.`}</span>
			</p>
			<button type="button" className="cw-btn" data-kind="plain" onClick={() => open({ kind: 'ai-consent' })}>
				{t`Ansehen`}
			</button>
			<button type="button" className="cw-icon" aria-label={t`Nicht zustimmen`} data-tip={t`Nicht zustimmen`} onClick={() => press(onGone)}>
				<Icon name="x" />
			</button>
		</div>
	);
}

/** Next to the agents of a channel: what holds, and the way to change it */
export function AiState() {
	const { agreed, open } = useCrew();
	return (
		<button type="button" className="cw-item !h-auto !px-2 !py-1.5" onClick={() => open({ kind: 'ai-consent' })}>
			<Icon name={agreed ? 'eye' : 'eye-slash'} className="h-4 w-4" />
			<span className="min-w-0 flex-1 text-sm">{agreed ? t`Agenten lesen deine Nachrichten` : t`Agenten lesen deine Nachrichten nicht`}</span>
		</button>
	);
}
