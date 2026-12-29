import { useEffect, useLayoutEffect, useSyncExternalStore } from 'react';
import { away, whoSpeaks, type Crew } from '$lib/crew/away';
import { useStore } from '$lib/react/useStore';
import { Icon } from '../ui/Icon';
import { PageLink } from '../ui/PageLink';
import styles from './CallDock.module.css';

const PROBLEM_MS = 9000;

function Running({ crew: { call, session } }: { crew: Crew }) {
	const { channel, state, muted, micLost, screen, people } = useSyncExternalStore(call.subscribe, call.getView);
	const name = useSyncExternalStore(session.subscribe, () => session.getView().channels.find((c) => c.id === channel)?.name ?? 'Gespräch');
	return (
		<>
			<PageLink href={`/crew?c=${channel}`} className={styles.back} aria-label={`Zurück zum Gespräch in ${name}`} title="Zurück zum Gespräch">
				<Icon name="speaker-high" className={styles.sign} />
				<span className={styles.text}>
					<span className={styles.name}>{name}</span>
					<span className={styles.state} data-warn={micLost || undefined}>
						{micLost ? 'Mikrofon unterbrochen' : screen === 'on' ? 'Du teilst deinen Bildschirm' : state === 'starting' ? 'Verbindung wird aufgebaut…' : whoSpeaks(people)}
					</span>
				</span>
			</PageLink>
			<button
				type="button"
				className={styles.button}
				data-off={muted || undefined}
				aria-pressed={muted}
				aria-label="Stumm schalten"
				title={muted ? 'Mikrofon einschalten' : 'Stumm schalten'}
				disabled={state !== 'on'}
				onClick={() => call.setMuted(!muted)}
			>
				<Icon name={muted ? 'microphone-slash' : 'microphone'} />
			</button>
			{screen !== 'off' && (
				<button type="button" className={styles.button} data-on="" aria-label="Freigabe beenden" title="Freigabe beenden" onClick={() => call.hide('screen')}>
					<Icon name="monitor-arrow-up" />
				</button>
			)}
			<button type="button" className={styles.button} data-end="" aria-label="Gespräch verlassen" title="Gespräch verlassen" onClick={() => call.leave()}>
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
			<button type="button" className={styles.button} aria-label="Hinweis schließen" title="Schließen" onClick={() => away.set(null)}>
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
		<section className={styles.bar} data-call-bar aria-label="Laufendes Gespräch">
			<div className={styles.inner}>{'crew' in now ? <Running crew={now.crew} /> : <Over problem={now.problem} />}</div>
		</section>
	);
}
