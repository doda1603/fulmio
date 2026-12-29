import { useState, type ReactNode } from 'react';
import { authService, type ModulePermissions, type User } from '$lib/authService';
import { config } from '$lib/config';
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

const DAY = new Intl.DateTimeFormat('de-DE', { day: 'numeric', month: 'short', year: 'numeric' });

/** How a message looks, with one that fits what this account uses */
function Sample({ user, on }: { user: User | null; on: boolean }) {
	const [title, body] = mayUse(user, 'crew')
		? ['Anna in #allgemein', 'Kommst du heute Abend?']
		: mayUse(user, 'weather')
			? ['Regen in 15 Minuten', 'Bei dir zu Hause, etwa eine Stunde lang']
			: ['Anna geht einkaufen', 'Fehlt noch etwas auf der Liste?'];
	return (
		<div className={s.sample} data-on={on || undefined} aria-hidden="true">
			<img src="/icon-192.png" alt="" width="40" height="40" />
			<div className="min-w-0 flex-1">
				<p className={s.sampleTitle}>{title}</p>
				<p className={s.sampleText}>{body}</p>
			</div>
			<span className={s.sampleTime}>jetzt</span>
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
		<Row icon="cloud-sun" title="Wetter" text={prefs ? describeWeatherPush(prefs) : 'Bericht, Warnungen, Regen und Pollen'}>
			<details className={s.more}>
				<summary>Auswählen</summary>
				<div className={s.weather}>
					<WeatherPushForm onChange={setOwn} />
				</div>
			</details>
		</Row>
	);
}

function ShoppingRow() {
	const { value, problem, change } = useSetting('push-shopping', fetchTripNotifications, saveTripNotifications);
	return <Row icon="shopping-cart-simple" title="Einkaufsliste" text="Wenn jemand einkaufen geht, für alle geteilten Listen" on={value} onChange={change} problem={problem} />;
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
	if (!response.ok) throw new Error(change ? 'Das ließ sich nicht speichern.' : 'Gerade nicht erreichbar.');
	return change ?? ((await response.json()) as Reminder);
}

function FinanceRow() {
	const { value, problem, change } = useSetting('push-finance', () => financeReminder(), financeReminder);
	return (
		<Row
			icon="compass"
			title="Finanzplan"
			text={
				<>
					{`Erinnerung an den Monatsabschluss${value ? `, am ${value.day}. um ${value.at} Uhr` : ''}. Den Zeitpunkt änderst du `}
					<PageLink href="/finanzplan#monatsabschluss">im Monatsabschluss</PageLink>.
				</>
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
					<>
						Direktnachrichten, Erwähnungen, Anrufe und neue Nachrichten. Wie viel, wählst du{' '}
						<PageLink href="/crew">in jedem Kanal</PageLink> über die Glocke. Die Zahl am App-Symbol zählt, was dir persönlich gilt.
					</>
				}
			/>
		)
	],
	['weather', () => <WeatherRow />],
	['shopping_list', () => <ShoppingRow />],
	['finance_plan', () => <FinanceRow />],
	['consumption_tracker', () => <Row icon="gauge" title="Verbrauchstracker" text="Erinnerung ans Ablesen, wenn 35 Tage lang kein Zählerstand dazukam" />]
];

async function loadQuiet(): Promise<QuietHours> {
	const prefs = await pushService.getPreferences();
	if (!prefs) throw new Error('Gerade nicht erreichbar.');
	return { enabled: prefs.quiet_enabled, start: prefs.quiet_start, end: prefs.quiet_end };
}

function Quiet() {
	const { value, problem, change } = useSetting('push-quiet', loadQuiet, (quiet) => pushService.saveQuietHours(quiet));
	return (
		<ul className={s.card}>
			<Row
				icon="moon"
				title="Ruhezeit"
				text="Dann bleibt es still, in allen Modulen. Durch kommen nur Unwetterwarnungen ab Stufe 3, Gewitter mit Hagel und was du auf eine Uhrzeit gelegt hast."
				on={value && value.enabled}
				onChange={(enabled) => value && change({ ...value, enabled })}
				problem={problem}
			>
				{value?.enabled && (
					<div className={s.times}>
						{/* Not controlled: with half a time in it, the field would jump back to the old one */}
						<label>
							Von
							<input type="time" defaultValue={value.start} onChange={(e) => e.currentTarget.value && change({ ...value, start: e.currentTarget.value })} />
						</label>
						<label>
							bis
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
		const problem = await failureOf(() => silenceDevice(id), 'Das hat nicht geklappt.');
		setBusy(null);
		if (problem) toast.error(problem);
		else toast.success('Auf diesem Gerät kommt nichts mehr an.');
	}

	return (
		<section className={s.late}>
			<h2 className={s.heading}>Andere Geräte</h2>
			<ul className={s.card}>
				{others.map((device) => (
					<li key={device.id} className={s.row}>
						<span className={s.rowIcon} aria-hidden="true">
							<Icon name={/iPhone|iPad|Android/.test(device.user_agent ?? '') ? 'device-mobile' : 'laptop'} duotone className="h-5 w-5" />
						</span>
						<div className="min-w-0 flex-1">
							<p className={s.rowTitle}>{deviceName(device.user_agent)}</p>
							{device.updated_at && <p className={s.rowText}>{`Angemeldet am ${DAY.format(new Date(device.updated_at))}`}</p>}
						</div>
						<button type="button" className={s.off} disabled={busy === device.id} aria-label={`${deviceName(device.user_agent)} ausschalten`} onClick={() => void silence(device.id)}>
							Ausschalten
						</button>
					</li>
				))}
			</ul>
		</section>
	);
}

const PERMISSIONS: Record<NotificationPermission, string> = { granted: 'erlaubt', denied: 'blockiert', default: 'noch nicht gefragt' };

async function readDiagnosis(): Promise<[string, string][]> {
	const env = readEnvironment();
	const registration = 'serviceWorker' in navigator ? await navigator.serviceWorker.getRegistration() : undefined;
	const subscription = env.supported ? await registration?.pushManager.getSubscription() : null;
	return [
		['Berechtigung', PERMISSIONS[env.permission]],
		['Service Worker', registration?.active ? 'läuft' : 'fehlt'],
		['Push-Dienst', subscription ? new URL(subscription.endpoint).host : 'kein Abo'],
		['Läuft als', env.app ? 'App im Paket' : env.standalone ? 'installierte App' : 'Seite im Browser'],
		['Zeitzone', Intl.DateTimeFormat().resolvedOptions().timeZone]
	];
}

/** For the operator, to look at when somebody says that nothing arrives */
function Diagnosis() {
	const { way } = usePushDevice();
	const { data } = useLoaded(`diagnosis-${way}`, readDiagnosis);
	return (
		<details className={`${s.diagnosis} ${s.late}`}>
			<summary>Diagnose für dieses Gerät</summary>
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
				<h1>Benachrichtigungen</h1>
				<p>Welche Geräte sich melden, worüber, und wann Ruhe ist.</p>
			</header>
			<div className={s.columns}>
				<div className={s.column}>
					<section className={s.device} aria-label="Dieses Gerät">
						<Sample user={user} on={way === 'on'} />
						<PushHere full weather={mayUse(user, 'weather')} className={s.here} />
					</section>
					<OtherDevices />
					{user?.is_admin && <Diagnosis />}
				</div>
				<div className={s.column}>
					<section>
						<h2 className={s.heading}>Worüber</h2>
						{rows.length > 0 ? (
							<ul className={s.card}>
								{rows.map(([module, Content]) => (
									<Content key={module} />
								))}
							</ul>
						) : (
							<p className={s.rowText}>Von deinen Modulen meldet sich keins von selbst.</p>
						)}
						<p className={s.note}>Gilt für alle deine Geräte.</p>
					</section>
					<section>
						<h2 className={s.heading}>Wann Ruhe ist</h2>
						<Quiet />
					</section>
				</div>
			</div>
		</main>
	);
}
