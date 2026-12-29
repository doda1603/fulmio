import { t } from '@lingui/core/macro';
import { Trans } from '@lingui/react/macro';
import { useState, type ReactNode } from 'react';
import { authService, type ModulePermissions, type User } from '$lib/authService';
import { config } from '$lib/config';
import { locale } from '$lib/i18n/language';
import type { IconName } from '$lib/icons/glyphs';
import { mayUse } from '$lib/moduleAccess';
import { silenceDevice } from '$lib/push/pushHere';
import { usePushDevice } from '$lib/push/usePushDevice';
import { deviceName, readEnvironment } from '$lib/push/way';
import { pushService, type QuietHours } from '$lib/pushService';
import { failureOf } from '$lib/react/errors';
import { useLoaded } from '$lib/react/useLoaded';
import { fetchTripNotifications, saveTripNotifications } from '$lib/shoppingListService';
import { toast } from '$lib/ui/toast';
import { describeWeatherPush, type PushPreferences } from '$lib/weather/pushPreferences';
import { Icon } from '../ui/Icon';
import { PageLink } from '../ui/PageLink';
import { WeatherPushForm } from '../weather/WeatherPush';
import s from './NotificationsPage.module.css';
import { PushHere } from './PushHere';
import { useSetting } from './useSetting';

const DAY = new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', year: 'numeric' });

/** How a message looks, with one that fits what this account uses */
function Sample({ user, on }: { user: User | null; on: boolean }) {
	const [title, body] = mayUse(user, 'crew')
		? [t`Anna in #allgemein`, t`Kommst du heute Abend?`]
		: mayUse(user, 'weather')
			? [t`Regen in 15 Minuten`, t`Bei dir zu Hause, etwa eine Stunde lang`]
			: [t`Anna geht einkaufen`, t`Fehlt noch etwas auf der Liste?`];
	return (
		<div className={s.sample} data-on={on || undefined} aria-hidden="true">
			<img src="/icon-192.png" alt="" width="40" height="40" />
			<div className="min-w-0 flex-1">
				<p className={s.sampleTitle}>{title}</p>
				<p className={s.sampleText}>{body}</p>
			</div>
			<span className={s.sampleTime}>{t`jetzt`}</span>
		</div>
	);
}

interface RowProps {
	icon: IconName;
	title: string;
	text: ReactNode;
	/** With a switch if there is one setting for it all */
	on?: boolean | null;
	onChange?: (on: boolean) => void;
	problem?: string | null;
	children?: ReactNode;
}

function Row({ icon, title, text, on, onChange, problem, children }: RowProps) {
	return (
		<li className={s.row}>
			<span className={s.rowIcon} aria-hidden="true">
				<Icon name={icon} duotone className="h-5 w-5" />
			</span>
			<div className="min-w-0 flex-1">
				<p className={s.rowTitle}>{title}</p>
				<p className={s.rowText}>{text}</p>
				{problem && (
					<p className={s.problem} role="alert">
						{problem}
					</p>
				)}
				{children}
			</div>
			{onChange && (
				<button type="button" role="switch" aria-checked={on === true} aria-label={title} className={s.switch} disabled={on === null} onClick={() => onChange(!on)}>
					<span />
				</button>
			)}
		</li>
	);
}

function WeatherRow() {
	const [own, setOwn] = useState<PushPreferences | null>(null);
	const { data } = useLoaded('push-weather', () => pushService.getPreferences());
	const prefs = own ?? data;
	return (
		<Row icon="cloud-sun" title={t`Wetter`} text={prefs ? describeWeatherPush(prefs) : t`Bericht, Warnungen, Regen und Pollen`}>
			<details className={s.more}>
				<summary>{t`Auswählen`}</summary>
				<div className={s.weather}>
					<WeatherPushForm onChange={setOwn} />
				</div>
			</details>
		</Row>
	);
}

function ShoppingRow() {
	const { value, problem, change } = useSetting('push-shopping', fetchTripNotifications, saveTripNotifications);
	return <Row icon="shopping-cart-simple" title={t`Einkaufsliste`} text={t`Wenn jemand einkaufen geht, für alle geteilten Listen`} on={value} onChange={change} problem={problem} />;
}

interface Reminder {
	enabled: boolean;
	day: number;
	at: string;
}

async function financeReminder(change?: Reminder): Promise<Reminder> {
	const response = await fetch(`${config.apiBaseUrl}/finance-plan/reminder`, {
		method: change ? 'PUT' : 'GET',
		headers: { ...authService.getAuthHeaders(), 'Content-Type': 'application/json' },
		body: change && JSON.stringify(change)
	});
	if (!response.ok) throw new Error(change ? t`Das ließ sich nicht speichern.` : t`Gerade nicht erreichbar.`);
	return change ?? ((await response.json()) as Reminder);
}

function FinanceRow() {
	const { value, problem, change } = useSetting('push-finance', () => financeReminder(), financeReminder);
	const { day, at } = value ?? {};
	return (
		<Row
			icon="compass"
			title={t`Finanzplan`}
			text={
				value ? (
					<Trans>
						Erinnerung an den Monatsabschluss, am {day}. um {at} Uhr. Den Zeitpunkt änderst du <PageLink href="/finanzplan#monatsabschluss">im Monatsabschluss</PageLink>.
					</Trans>
				) : (
					<Trans>
						Erinnerung an den Monatsabschluss. Den Zeitpunkt änderst du <PageLink href="/finanzplan#monatsabschluss">im Monatsabschluss</PageLink>.
					</Trans>
				)
			}
			on={value && value.enabled}
			onChange={(enabled) => value && change({ ...value, enabled })}
			problem={problem}
		/>
	);
}

/** Modules that send messages, in this order */
const ROWS: [keyof ModulePermissions, () => ReactNode][] = [
	[
		'crew',
		() => (
			<Row
				icon="chats-circle"
				title="Crew"
				text={
					<Trans>
						Direktnachrichten, Erwähnungen, Anrufe und neue Nachrichten. Wie viel, wählst du{' '}
						<PageLink href="/crew">in jedem Kanal</PageLink> über die Glocke. Die Zahl am App-Symbol zählt, was dir persönlich gilt.
					</Trans>
				}
			/>
		)
	],
	['weather', () => <WeatherRow />],
	['shopping_list', () => <ShoppingRow />],
	['finance_plan', () => <FinanceRow />],
	['consumption_tracker', () => <Row icon="gauge" title={t`Verbrauchstracker`} text={t`Erinnerung ans Ablesen, wenn 35 Tage lang kein Zählerstand dazukam`} />]
];

async function loadQuiet(): Promise<QuietHours> {
	const prefs = await pushService.getPreferences();
	if (!prefs) throw new Error(t`Gerade nicht erreichbar.`);
	return { enabled: prefs.quiet_enabled, start: prefs.quiet_start, end: prefs.quiet_end };
}

function Quiet() {
	const { value, problem, change } = useSetting('push-quiet', loadQuiet, (quiet) => pushService.saveQuietHours(quiet));
	return (
		<ul className={s.card}>
			<Row
				icon="moon"
				title={t`Ruhezeit`}
				text={t`Dann bleibt es still, in allen Modulen. Durch kommen nur Unwetterwarnungen ab Stufe 3, Gewitter mit Hagel und was du auf eine Uhrzeit gelegt hast.`}
				on={value && value.enabled}
				onChange={(enabled) => value && change({ ...value, enabled })}
				problem={problem}
			>
				{value?.enabled && (
					<div className={s.times}>
						{/* Not controlled: with half a time in it, the field would jump back to the old one */}
						<label>
							{t`Von`}
							<input type="time" defaultValue={value.start} onChange={(e) => e.currentTarget.value && change({ ...value, start: e.currentTarget.value })} />
						</label>
						<label>
							{t`bis`}
							<input type="time" defaultValue={value.end} onChange={(e) => e.currentTarget.value && change({ ...value, end: e.currentTarget.value })} />
						</label>
					</div>
				)}
			</Row>
		</ul>
	);
}

function OtherDevices() {
	const { others } = usePushDevice();
	const [busy, setBusy] = useState<string | null>(null);
	if (others.length === 0) return null;

	async function silence(id: string) {
		setBusy(id);
		const problem = await failureOf(() => silenceDevice(id), t`Das hat nicht geklappt.`);
		setBusy(null);
		if (problem) toast.error(problem);
		else toast.success(t`Auf diesem Gerät kommt nichts mehr an.`);
	}

	return (
		<section className={s.late}>
			<h2 className={s.heading}>{t`Andere Geräte`}</h2>
			<ul className={s.card}>
				{others.map((device) => (
					<li key={device.id} className={s.row}>
						<span className={s.rowIcon} aria-hidden="true">
							<Icon name={/iPhone|iPad|Android/.test(device.user_agent ?? '') ? 'device-mobile' : 'laptop'} duotone className="h-5 w-5" />
						</span>
						<div className="min-w-0 flex-1">
							<p className={s.rowTitle}>{deviceName(device.user_agent)}</p>
							{device.updated_at && <p className={s.rowText}>{t`Angemeldet am ${DAY.format(new Date(device.updated_at))}`}</p>}
						</div>
						<button type="button" className={s.off} disabled={busy === device.id} aria-label={t`${deviceName(device.user_agent)} ausschalten`} onClick={() => void silence(device.id)}>
							{t`Ausschalten`}
						</button>
					</li>
				))}
			</ul>
		</section>
	);
}

const PERMISSIONS: Record<NotificationPermission, string> = { granted: t`erlaubt`, denied: t`blockiert`, default: t`noch nicht gefragt` };

// The apps have no address at a push service, only an ID there
/* eslint-disable lingui/no-unlocalized-strings -- names, the same in every language */
const serviceOf = (endpoint: string) => (endpoint.startsWith('fcm:') ? 'Firebase' : endpoint.startsWith('apns:') ? ['Apple', endpoint.split(':')[1]].join(', ') : new URL(endpoint).host);
/* eslint-enable lingui/no-unlocalized-strings */

async function readDiagnosis(): Promise<[string, string][]> {
	const env = readEnvironment();
	const registration = 'serviceWorker' in navigator ? await navigator.serviceWorker.getRegistration() : undefined;
	const subscription = env.supported ? await registration?.pushManager.getSubscription() : null;
	return [
		[t`Berechtigung`, PERMISSIONS[env.permission]],
		...(env.app ? [] : [['Service Worker', registration?.active ? t`läuft` : t`fehlt`] as [string, string]]),
		[t`Push-Dienst`, subscription ? serviceOf(subscription.endpoint) : t`kein Abo`],
		[t`Läuft als`, env.app ? t`App im Paket` : env.standalone ? t`installierte App` : t`Seite im Browser`],
		[t`Zeitzone`, Intl.DateTimeFormat().resolvedOptions().timeZone]
	];
}

/** For the operator, to look at when somebody says that nothing arrives */
function Diagnosis() {
	const { way } = usePushDevice();
	const { data } = useLoaded(`diagnosis-${way}`, readDiagnosis);
	return (
		<details className={`${s.diagnosis} ${s.late}`}>
			<summary>{t`Diagnose für dieses Gerät`}</summary>
			<dl>
				{data?.map(([label, value]) => (
					<div key={label}>
						<dt>{label}</dt>
						<dd>{value}</dd>
					</div>
				))}
			</dl>
		</details>
	);
}

export function NotificationsPage({ user }: { user: User | null }) {
	const { way } = usePushDevice();
	const rows = ROWS.filter(([module]) => mayUse(user, module));
	return (
		<main className={s.page}>
			<header className={s.head}>
				<h1>{t`Benachrichtigungen`}</h1>
				<p>{t`Welche Geräte sich melden, worüber, und wann Ruhe ist.`}</p>
			</header>
			<div className={s.columns}>
				<div className={s.column}>
					<section className={s.device} aria-label={t`Dieses Gerät`}>
						<Sample user={user} on={way === 'on'} />
						<PushHere full weather={mayUse(user, 'weather')} className={s.here} />
					</section>
					<OtherDevices />
					{user?.is_admin && <Diagnosis />}
				</div>
				<div className={s.column}>
					<section>
						<h2 className={s.heading}>{t`Worüber`}</h2>
						{rows.length > 0 ? (
							<ul className={s.card}>
								{rows.map(([module, Content]) => (
									<Content key={module} />
								))}
							</ul>
						) : (
							<p className={s.rowText}>{t`Von deinen Modulen meldet sich keins von selbst.`}</p>
						)}
						<p className={s.note}>{t`Gilt für alle deine Geräte.`}</p>
					</section>
					<section>
						<h2 className={s.heading}>{t`Wann Ruhe ist`}</h2>
						<Quiet />
					</section>
				</div>
			</div>
		</main>
	);
}
