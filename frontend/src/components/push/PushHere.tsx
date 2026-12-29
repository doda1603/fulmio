import { plural, t } from '@lingui/core/macro';
import { useState, useTransition } from 'react';
import type { TestResult } from '$lib/push/device';
import { enablePush, pushHere } from '$lib/push/pushHere';
import { usePushDevice } from '$lib/push/usePushDevice';
import { homeScreenSteps, readEnvironment, silentHints, unblockSteps, type PushEnvironment, type PushWay, type Step } from '$lib/push/way';
import { failureOf } from '$lib/react/errors';
import { Icon } from '../ui/Icon';
import s from './PushHere.module.css';

interface Props {
	/** Whether switching on here includes messages about the weather, see enablePush */
	weather?: boolean;
	/** With test message and switching off. Without, one line is enough once it is on. */
	full?: boolean;
	/** Sets the colours, see PushHere.module.css */
	className?: string;
	onEnabled?: () => void;
}

const TESTS: Record<TestResult | 'running', string> = {
	running: t`Eine Test-Meldung ist unterwegs …`,
	arrived: t`Die Test-Meldung ist angekommen.`,
	sent: t`Der Push-Dienst hat die Test-Meldung angenommen, hier angekommen ist sie noch nicht.`,
	failed: t`Der Push-Dienst nimmt gerade nichts an. Versuch es später noch einmal.`,
	unconfigured: t`Dem Server fehlen die Schlüssel für Push. Das kann nur der Betreiber ändern.`
};

function wordsFor(way: PushWay, lost: boolean, others: number, { platform, app, permission }: PushEnvironment): { title: string; text: string } {
	switch (way) {
		case 'on':
			return { title: t`Auf diesem Gerät an`, text: others > 0 ? t`Meldungen kommen hier an, dazu ${plural(others, { one: 'auf einem anderen Gerät', other: 'auf # anderen Geräten' })}.` : t`Meldungen kommen hier an.` };
		case 'blocked':
			return { title: app ? t`Das Gerät blockiert Meldungen` : t`Der Browser blockiert Meldungen`, text: t`Fragen darf Fulmio nicht noch einmal. So erlaubst du sie:` };
		case 'install':
			return { title: t`Auf iPhone und iPad geht das in der App`, text: t`Apple erlaubt Meldungen nur für Apps auf dem Home-Bildschirm. So kommt Fulmio dorthin:` };
		case 'app':
			return {
				title: t`Diese Fassung der App kann keine Meldungen empfangen`,
				text: t`Deine anderen Geräte und der Browser melden sich trotzdem, wenn du sie dort einschaltest.`
			};
		case 'unsupported':
			return {
				title: t`Dieser Browser kann keine Meldungen empfangen`,
				text: platform === 'ios' ? t`Das iPhone braucht dafür mindestens iOS 16.4.` : t`Chrome, Edge, Firefox und Safari können es, in einem privaten Fenster aber nicht.`
			};
		default:
			if (lost) return { title: t`Meldungen sind hier ausgegangen`, text: app ? t`Einmal einschalten, dann kommen sie wieder.` : t`Der Browser hat sie abgeschaltet. Einmal einschalten, dann kommen sie wieder.` };
			return {
				title: t`Auf diesem Gerät aus`,
				text: others > 0 ? t`Bisher gehen sie nur an ${plural(others, { one: 'ein anderes Gerät', other: '# andere Geräte' })}.` : permission === 'granted' ? t`Erlaubt sind sie hier schon, einschalten genügt.` : app ? t`Gleich fragt dich das Gerät, ob Fulmio sie zeigen darf.` : t`Der Browser fragt dich gleich, ob er sie zeigen darf.`
			};
	}
}

export function Steps({ steps }: { steps: readonly Step[] }) {
	return (
		<ol className={s.steps}>
			{steps.map((step) => (
				<li key={step.text}>
					<span>
						{step.text}{' '}
						{step.cap && (
							<span className={s.cap}>
								<Icon name={step.cap.icon} className="h-4 w-4" />
								{step.cap.label}
							</span>
						)}
					</span>
				</li>
			))}
		</ol>
	);
}

/** Push on this device, the same in every module: what is the matter, and the one way that leads on from there. */
export function PushHere({ weather = false, full = false, className = '', onEnabled }: Props) {
	const { way, lost, others } = usePushDevice(true);
	const [test, setTest] = useState<TestResult | 'running' | null>(null);
	const [problem, setProblem] = useState<string | null>(null);
	const [busy, start] = useTransition();
	if (!way) return full ? <div className={`${s.here} ${className}`} aria-busy="true" data-way="wait" /> : null;

	const env = readEnvironment();
	const { title, text } = wordsFor(way, lost, others.length, env);

	function run(action: () => Promise<void>) {
		setProblem(null);
		setTest(null);
		start(async () => {
			const failed = await failureOf(action, t`Das hat nicht geklappt.`);
			setProblem(failed);
			if (failed) setTest(null);
		});
	}
	async function tryOut() {
		setTest('running');
		setTest(await pushHere.test());
	}
	const enable = () =>
		run(async () => {
			await enablePush(weather);
			onEnabled?.();
			await tryOut();
		});

	return (
		<div className={`${s.here} ${className}`} data-way={way}>
			<div className={s.state}>
				<span className={s.sign} aria-hidden="true">
					<Icon name={way === 'on' ? 'bell-ringing' : way === 'install' ? 'device-mobile' : 'bell-slash'} className="h-5 w-5" />
				</span>
				<div className="min-w-0 flex-1" role="status">
					<p className={s.title}>{title}</p>
					<p className={s.text}>{text}</p>
				</div>
			</div>

			{way === 'blocked' && <Steps steps={unblockSteps(env)} />}
			{way === 'install' && <Steps steps={homeScreenSteps(env.browser)} />}

			{(way === 'off' || (way === 'on' && full)) && (
				<div className={s.actions}>
					{way === 'off' ? (
						<button type="button" className={s.main} disabled={busy} onClick={enable}>
							{busy ? t`Wird eingeschaltet …` : lost ? t`Wieder einschalten` : t`Auf diesem Gerät einschalten`}
						</button>
					) : (
						<>
							<button type="button" className={s.plain} disabled={busy} onClick={() => run(tryOut)}>
								{t`Test-Meldung`}
							</button>
							<button type="button" className={s.plain} disabled={busy} onClick={() => run(pushHere.disable)}>
								{t`Hier ausschalten`}
							</button>
						</>
					)}
				</div>
			)}

			{(test || problem) && (
				<div className={s.result}>
					<p role={problem ? 'alert' : 'status'} data-bad={!!problem || test === 'failed' || test === 'unconfigured' || undefined}>
						{problem ?? TESTS[test!]}
					</p>
					{(test === 'arrived' || test === 'sent') && (
						<details open={test === 'sent'}>
							<summary>{t`Nichts gesehen?`}</summary>
							<ul>
								{silentHints(env).map((hint) => (
									<li key={hint}>{hint}</li>
								))}
							</ul>
						</details>
					)}
				</div>
			)}
		</div>
	);
}
