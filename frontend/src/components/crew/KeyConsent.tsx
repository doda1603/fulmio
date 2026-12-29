import { t } from '@lingui/core/macro';
import { useActionState } from 'react';
import type { CrewChannel, CrewServer } from '$lib/crew/types';
import { Icon } from '../ui/Icon';
import { useCrew } from './context';
import { attempt, press, Problem } from './parts';

/**
 * In a private channel the owner of the server is not in, agents would show them at OpenRouter
 * what is written there. So somebody who runs the channel has to agree, never the owner.
 */
export function KeyConsent({ channel, server }: { channel: CrewChannel; server: CrewServer | undefined }) {
	const { session } = useCrew();
	const [problem, allow, busy] = useActionState((_: string | null, on: boolean) => attempt(() => session.run((api) => api.allowOwnKey(channel.id, on))), null);
	if (!channel.own_key || !server?.ai_owner) return null;
	const waits = channel.own_key === 'ask';
	const mine = server.role === 'owner';
	const owner = server.ai_owner;
	return (
		<section className="cw-way" data-chosen={waits || undefined}>
			<h3 className="flex items-center gap-2 font-bold">
				<Icon name="robot" />
				{waits ? t`Agenten antworten hier noch nicht` : t`Agenten dürfen hier antworten`}
			</h3>
			<p className="cw-note">
				{mine
					? t`Auf diesem Server laufen sie über dein OpenRouter-Konto. Du könntest dort nachlesen, was Agenten in diesem privaten Kanal gefragt werden und was sie dafür lesen: die letzten Nachrichten und das Gedächtnis.`
					: t`Auf diesem Server laufen sie über das OpenRouter-Konto von ${owner}. ${owner} könnte dort nachlesen, was Agenten in diesem privaten Kanal gefragt werden und was sie dafür lesen: die letzten Nachrichten und das Gedächtnis.`}
			</p>
			{mine ? (
				waits && <p className="cw-note">{t`Zustimmen muss jemand anderes, der diesen Kanal verwaltet.`}</p>
			) : channel.manages ? (
				<button type="button" className="cw-btn w-full" data-kind={waits ? 'main' : 'plain'} disabled={busy} onClick={() => press(() => allow(waits))}>
					{waits ? t`Für diesen Kanal erlauben` : t`Nicht mehr erlauben`}
				</button>
			) : (
				waits && <p className="cw-note">{t`Erlauben kann es, wer diesen Kanal verwaltet.`}</p>
			)}
			<Problem text={problem} />
		</section>
	);
}
