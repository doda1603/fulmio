import { t } from '@lingui/core/macro';
import { useState, useTransition } from 'react';
import { enablePush, pushHere } from '$lib/push/pushHere';
import { mayOffer, refuseOffer } from '$lib/push/record';
import { usePushDevice } from '$lib/push/usePushDevice';
import { readEnvironment } from '$lib/push/way';
import { failureOf } from '$lib/react/errors';
import { toast } from '$lib/ui/toast';
import { Icon } from '../ui/Icon';
import { useCrew } from './context';

/**
 * Asks above the text field whether messages may come to this device. Never while the page loads:
 * only once somebody has written and so may expect an answer, or if push has worked here before.
 */
export function PushOffer({ wrote }: { wrote: boolean }) {
	const { me, open, complain } = useCrew();
	const { way, lost } = usePushDevice();
	const [env] = useState(readEnvironment);
	const [gone, setGone] = useState(() => !mayOffer(me.id, Date.now()));
	const [busy, start] = useTransition();
	/** On the home screen of an iPhone it is there for just that */
	const expected = env.platform === 'ios' && env.standalone;
	if (gone || !(wrote || lost || expected) || !(way === 'off' || way === 'install' || (way === 'blocked' && lost))) return null;

	function enable() {
		start(async () => {
			const problem = await failureOf(() => enablePush(false), t`Das hat nicht geklappt.`);
			if (problem) {
				complain(problem);
				open({ kind: 'push' });
				return;
			}
			toast.success(t`Meldungen sind an. Gleich kommt eine zum Ausprobieren.`);
			// It says itself whether it got through, by appearing
			void pushHere.test().catch(() => {});
		});
	}

	return (
		<div className="cw-offer" role="region" aria-label={t`Meldungen`}>
			<Icon name="bell-ringing" className="h-5 w-5 shrink-0" />
			<p>
				<strong>{lost ? t`Meldungen sind hier ausgegangen` : t`Antworten nicht verpassen`}</strong>
				<span>{way === 'install' ? t`Geht mit der App auf dem Home-Bildschirm.` : lost ? t`Der Browser hat sie abgeschaltet.` : t`Crew meldet sich, auch wenn sie zu ist.`}</span>
			</p>
			<button type="button" className="cw-btn" data-kind="main" disabled={busy} onClick={way === 'off' ? enable : () => open({ kind: 'push' })}>
				{way === 'off' ? t`Einschalten` : t`So geht’s`}
			</button>
			<button
				type="button"
				className="cw-icon"
				aria-label={t`Nicht jetzt`}
				data-tip={t`Nicht jetzt`}
				onClick={() => {
					refuseOffer(me.id, Date.now());
					setGone(true);
				}}
			>
				<Icon name="x" />
			</button>
		</div>
	);
}
