import { t } from '@lingui/core/macro';
import { useEffect, useLayoutEffect, useSyncExternalStore } from 'react';
import { away, whoSpeaks, type Crew } from '$lib/crew/away';
import { useStore } from '$lib/react/useStore';
import { Icon } from '../ui/Icon';
import { PageLink } from '../ui/PageLink';
import { RunningTime } from '../ui/RunningTime';
import styles from './CallDock.module.css';

const PROBLEM_MS = 9000;

function Running({ crew: { call, session } }: { crew: Crew }) {
	const { channel, state, muted, micLost, screen, people } = useSyncExternalStore(call.subscribe, call.getView);
	const name = useSyncExternalStore(session.subscribe, () => session.getView().channels.find((c) => c.id === channel)?.name ?? t`Gespräch`);
	const since = useSyncExternalStore(session.subscribe, () => (channel ? session.getView().since[channel] : undefined));
	return (
		<>
			<PageLink href={`/crew?c=${channel}`} className={styles.back} aria-label={t`Zurück zum Gespräch in ${name}`} title={t`Zurück zum Gespräch`}>
				<Icon name="speaker-high" className={styles.sign} />
				<span className={styles.text}>
					<span className={styles.title}>
						<span className={styles.name}>{name}</span>
						{since !== undefined && <RunningTime since={since} className={styles.lasts} />}
					</span>
					<span className={styles.state} data-warn={micLost || undefined}>
						{micLost ? t`Mikrofon unterbrochen` : screen === 'on' ? t`Du teilst deinen Bildschirm` : state === 'starting' ? t`Verbindung wird aufgebaut…` : whoSpeaks(people)}
					</span>
				</span>
			</PageLink>
			<button
				type="button"
				className={styles.button}
				data-off={muted || undefined}
				aria-pressed={muted}
				aria-label={t`Stumm schalten`}
				title={muted ? t`Mikrofon einschalten` : t`Stumm schalten`}
				disabled={state !== 'on'}
				onClick={() => call.setMuted(!muted)}
			>
				<Icon name={muted ? 'microphone-slash' : 'microphone'} />
			</button>
			{screen !== 'off' && (
				<button type="button" className={styles.button} data-on="" aria-label={t`Freigabe beenden`} title={t`Freigabe beenden`} onClick={() => call.hide('screen')}>
					<Icon name="monitor-arrow-up" />
				</button>
			)}
			<button type="button" className={styles.button} data-end="" aria-label={t`Gespräch verlassen`} title={t`Gespräch verlassen`} onClick={() => call.leave()}>
				<Icon name="phone-disconnect" />
			</button>
		</>
	);
}

function Over({ problem }: { problem: string }) {
	useEffect(() => {
		const timer = setTimeout(() => away.set(null), PROBLEM_MS);
		return () => clearTimeout(timer);
	}, []);
	return (
		<>
			<p className={styles.problem} role="alert">
				{problem}
			</p>
			<button type="button" className={styles.button} aria-label={t`Hinweis schließen`} title={t`Schließen`} onClick={() => away.set(null)}>
				<Icon name="x" />
			</button>
		</>
	);
}

/**
 * Stands above every other module while a conversation of Crew goes on. It takes its own
 * room instead of covering something: whatever sticks to the top of a page adds --call-bar.
 */
export function CallDock() {
	const now = useStore(away);
	const shown = now !== null;
	useLayoutEffect(() => {
		if (!shown) return;
		const { dataset } = document.documentElement;
		dataset.call = '';
		return () => void delete dataset.call;
	}, [shown]);
	if (!now) return null;
	return (
		<section className={styles.bar} data-call-bar aria-label={t`Laufendes Gespräch`}>
			<div className={styles.inner}>{'crew' in now ? <Running crew={now.crew} /> : <Over problem={now.problem} />}</div>
		</section>
	);
}
