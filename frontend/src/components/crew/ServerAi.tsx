import { t } from '@lingui/core/macro';
import { Trans } from '@lingui/react/macro';
import { useActionState, useOptimistic, useState, type ReactNode } from 'react';
import { formatDollars, readNumber, type ManageSetup } from '$lib/crew/adminApi';
import { answerCents, answersFor, answersPerDay, formatCents, nameParts } from '$lib/crew/models';
import { keyNote, manageServer, modelUses, PRESETS, serverAiApi, spentPercent, type OwnAccount, type Preset, type ServerAi, type ServerLimits } from '$lib/crew/serverAi';
import type { CrewServer } from '$lib/crew/types';
import { submitTo } from '$lib/react/submitTo';
import { useLoaded } from '$lib/react/useLoaded';
import type { IconName } from '$lib/icons/glyphs';
import { Icon } from '../ui/Icon';
import { Toggle } from './AgentFields';
import { ConnectAi } from './ConnectAi';
import { useCrew } from './context';
import { Costs, ManageFrame, NumberLine, typed } from './Manage';
import { Agents } from './ManageAgents';
import { Models } from './ManageModels';
import { SharedSkills } from './ManageSkills';
import { attempt, press, Problem } from './parts';

export type ServerAiTab = 'uebersicht' | 'agenten' | 'modelle' | 'skills' | 'limits' | 'kosten';

const TABS: { id: ServerAiTab; label: string }[] = [
	{ id: 'uebersicht', label: t`Übersicht` },
	{ id: 'agenten', label: t`Agenten` },
	{ id: 'modelle', label: t`Modelle` },
	{ id: 'skills', label: t`Skills` },
	{ id: 'limits', label: t`Limits` },
	{ id: 'kosten', label: t`Kosten` }
];

export const serverAiTab = (value: string | null): ServerAiTab => TABS.find((t) => t.id === value)?.id ?? 'uebersicht';

/** Who pays for the agents of a server and what they may do. For its owner, in place of the chat. */
export function ServerAiPage({ server, tab, back, onTab }: { server: CrewServer; tab: ServerAiTab; back: ReactNode; onTab: (tab: ServerAiTab) => void }) {
	const [round, setRound] = useState(0);
	// Connected or not may change on another device
	const { data, error } = useLoaded(`${server.id}-${server.ai_owner ?? ''}-${round}`, () => serverAiApi.get(server.id));
	/** Saved here since it was loaded */
	const [changed, setChanged] = useState<Partial<ServerLimits>>({});
	const own = data?.own && { ...data.own, ...changed };
	const reload = () => {
		setChanged({});
		setRound((n) => n + 1);
	};
	return (
		<ManageFrame title={t`KI auf ${server.name}`} tabs={own ? TABS : []} tab={tab} back={back} onTab={onTab}>
			<Problem text={error} />
			{!data && !error && (
				<p className="cw-note" role="status">
					{t`Wird geladen…`}
				</p>
			)}
			{data && !own && <Choice server={server} ai={data} onConnected={reload} />}
			{data && own && <Connected server={server} own={own} presets={data.presets} offered={data.offered} tab={tab} round={round} onTab={onTab} onSaved={(part) => setChanged((last) => ({ ...last, ...part }))} onReload={reload} />}
		</ManageFrame>
	);
}

// ---- Before there is an account

function Choice({ server, ai, onConnected }: { server: CrewServer; ai: ServerAi; onConnected: () => void }) {
	const usual = ai.presets.find((p) => p.id === 'balanced')?.model;
	const count = usual && answersFor(usual, 1);
	return (
		<>
			<p>{t`Wer soll die Agenten auf diesem Server bezahlen und einrichten?`}</p>
			<section className="cw-way">
				<h3 className="flex items-center gap-2 text-lg font-bold">
					<Icon name="robot" />
					<span className="flex-1">{t`Die KI des Betreibers`}</span>
					<span className="cw-trait">
						<Icon name="check" className="h-3.5 w-3.5" />
						{t`gilt gerade`}
					</span>
				</h3>
				<p className="cw-note">{t`Kostet dich nichts. Agenten, Modelle und Tagesgrenzen gibt der Betreiber der App vor. Du musst nichts tun.`}</p>
			</section>
			<section className="cw-way" data-chosen={ai.offered || undefined}>
				<h3 className="flex items-center gap-2 text-lg font-bold">
					<Icon name="sliders-horizontal" />
					{t`Dein eigenes OpenRouter-Konto`}
				</h3>
				<p className="cw-note">
					{t`Du zahlst selbst, was die Agenten hier verbrauchen, und bestimmst alles: welche Agenten, Modelle und Skills es gibt, wie stark sie sind und wo Schluss ist. OpenRouter ist ein Dienst, der viele KI-Modelle über ein Konto anbietet, abgerechnet nach Verbrauch.`}
				</p>
				{usual && count && (
					<p>
						<Trans>
							<span className="text-2xl font-extrabold">1 $</span> reicht für rund {count} Antworten mit {nameParts(usual.name).short}.
						</Trans>
					</p>
				)}
				{ai.offered ? (
					<>
						<ol className="space-y-2.5">
							{[t`Konto bei OpenRouter anlegen und Guthaben laden, falls du noch keins hast.`, t`Hier verbinden. Du meldest dich dort an und bestätigst, das Limit ist schon eingetragen.`, t`Aussuchen, wie stark die Agenten sein sollen. Fertig, zum Start bekommst du Kopien der Agenten von hier.`].map((step, i) => (
								<li key={step} className="flex gap-3">
									<span className="cw-step" aria-hidden="true">
										{i + 1}
									</span>
									<span className="pt-0.5">{step}</span>
								</li>
							))}
						</ol>
						<ConnectAi server={server} onDone={onConnected} />
						<Honest />
					</>
				) : (
					<p className="cw-note font-semibold">{t`Der Betreiber lässt das gerade nicht zu.`}</p>
				)}
			</section>
		</>
	);
}

const TRUTHS = [
	{ title: t`Alle hier fragen auf deine Kosten`, text: t`Zu Beginn höchstens 1 $ am Tag, je Mitglied 0,20 $. Beides stellst du danach ein. Ist dein Guthaben leer, schweigen die Agenten.` },
	{ title: t`Dein Schlüssel`, text: t`Er liegt verschlüsselt beim Betreiber der App, zu sehen sind nur die letzten vier Zeichen. Technisch könnte der Betreiber ihn trotzdem auslesen. Auch deshalb ist das Limit bei OpenRouter sinnvoll.` },
	{ title: t`Alle sehen, dass es dein Konto ist`, text: t`OpenRouter kann dir auf Wunsch zeigen, was Agenten gefragt werden und dafür lesen. In privaten Kanälen ohne dich antworten sie deshalb erst, wenn dort jemand zustimmt.` }
];

function Honest() {
	return (
		<div className="space-y-2.5 border-t pt-4" style={{ borderColor: 'var(--cw-line)' }}>
			<h4 className="cw-label">{t`Gut zu wissen`}</h4>
			{TRUTHS.map((truth) => (
				<p key={truth.title} className="cw-note">
					<strong style={{ color: 'var(--cw-ink)' }}>{truth.title}.</strong> {truth.text}
				</p>
			))}
		</div>
	);
}

// ---- With an account

interface ConnectedProps {
	server: CrewServer;
	own: OwnAccount;
	presets: Preset[];
	offered: boolean;
	tab: ServerAiTab;
	/** Grows with every reload */
	round: number;
	onTab: (tab: ServerAiTab) => void;
	onSaved: (part: Partial<ServerLimits>) => void;
	/** Something has changed that this page does not know by itself */
	onReload: () => void;
}

const SUBSTITUTE = { title: t`Automatisch`, note: t`Das nächstbeste aus deinen Modellen.` };

function Connected({ server, own, presets, offered, tab, round, onTab, onSaved, onReload }: ConnectedProps) {
	const { data: setup, error } = useLoaded(`${server.id}-setup-${round}`, () => serverAiApi.setup(server.id));
	// What was tapped shows at once and goes back by itself if it cannot be saved
	const [shown, show] = useOptimistic(own, (now: OwnAccount, part: Partial<ServerLimits>) => ({ ...now, ...part }));
	const [problem, run] = useActionState((_: string | null, part: Partial<ServerLimits>) => {
		show(part);
		return attempt(async () => {
			await serverAiApi.save(server.id, part);
			onSaved(part);
		});
	}, null);
	const save = (part: Partial<ServerLimits>) => press(() => run(part));
	const manage = manageServer(server.id);
	const usual = { title: t`Folgt der Schnellwahl`, note: t`Stellst du in der Übersicht ein.`, model: presets.find((p) => p.id === shown.preset)?.model };
	const setupNeeded = tab === 'agenten' || tab === 'modelle' || tab === 'skills';
	return (
		<>
			{tab === 'uebersicht' && <Overview server={server} own={shown} presets={presets} offered={offered} setup={setup} onTab={onTab} onSave={save} onAccount={onReload} />}
			{setup && tab === 'agenten' && (
				<>
					<p className="cw-note">{t`Diese Agenten gibt es nur auf diesem Server. Angefangen hast du mit Kopien von denen des Betreibers, ändern kannst du alles.`}</p>
					<Agents setup={setup} api={manage} usual={usual} substitute={SUBSTITUTE} others={t`Moderatoren`} onChange={onReload} />
					<section className="space-y-5 pt-2">
						<h3 className="cw-label">{t`Agenten, die Mitglieder sich selbst angelegt haben`}</h3>
						<Toggle title={t`Mitglieder dürfen sie mitbringen`} note={t`Sie nehmen immer das Modell der Schnellwahl, und jede Frage an sie zahlst du.`} on={shown.guests} onChange={(guests) => save({ guests })} />
						{shown.guests && <Toggle title={t`Sie dürfen ins Internet`} note={t`Eine Suche kostet rund 0,5 Cent.`} on={shown.guest_internet} onChange={(guest_internet) => save({ guest_internet })} />}
					</section>
				</>
			)}
			{setup && tab === 'modelle' && (
				<Models
					setup={setup}
					api={manage}
					intro={t`Mit diesen Modellen arbeiten die Agenten auf diesem Server, auch die Schnellwahl sucht hier aus. Eingeschaltete kann wählen, wer einen Kanal verwaltet.`}
					choosers={t`Moderatoren`}
					uses={modelUses(setup, presets)}
					onChange={onReload}
				/>
			)}
			{setup && tab === 'skills' && <SharedSkills setup={setup} api={manage} scope={t`auf diesem Server`} onChange={onReload} />}
			{setupNeeded && !setup && !error && (
				<p className="cw-note" role="status">
					{t`Wird geladen…`}
				</p>
			)}
			{tab === 'limits' && <Limits server={server} own={own} onSaved={onSaved} />}
			{tab === 'kosten' && <Costs source={server.id} load={(days) => serverAiApi.spend(server.id, days)} note={t`Das zahlst du über dein OpenRouter-Konto. Private Kanäle ohne dich und Agenten anderer stehen ohne Namen da.`} />}
			<Problem text={problem ?? (setupNeeded ? error : null)} />
		</>
	);
}

interface OverviewProps {
	server: CrewServer;
	own: OwnAccount;
	presets: Preset[];
	offered: boolean;
	setup: ManageSetup | null;
	onTab: (tab: ServerAiTab) => void;
	onSave: (part: Partial<ServerLimits>) => void;
	/** Another key, or none any more */
	onAccount: () => void;
}

function Overview({ server, own, presets, offered, setup, onTab, onSave, onAccount }: OverviewProps) {
	const ways: { tab: ServerAiTab; icon: IconName; label: string; note: string }[] = [
		{ tab: 'agenten', icon: 'robot', label: t`Agenten`, note: setup ? setup.agents.filter((a) => a.active).map((a) => a.name).join(', ') || t`Noch keiner` : '…' },
		{ tab: 'modelle', icon: 'cpu', label: t`Modelle`, note: setup ? t`${setup.models.length} in deiner Liste` : '…' },
		{ tab: 'skills', icon: 'toolbox', label: t`Skills`, note: setup ? (setup.skills.length === 0 ? t`Noch keine` : setup.skills.map((s) => s.name).join(', ')) : '…' }
	];
	return (
		<>
			{!offered && <p className="cw-problem">{t`Der Betreiber hat eigene OpenRouter-Konten abgeschaltet. Bis er es ändert, antwortet hier kein Agent. Oder du wechselst unten zu seiner KI.`}</p>}
			<Today server={server} own={own} />
			<fieldset className="space-y-3">
				<legend className="pb-2 text-lg font-bold">{t`Wie stark sollen die Agenten sein?`}</legend>
				<div className="grid gap-2 md:grid-cols-3">
					{presets.map((preset) => (
						<PresetCard key={preset.id} preset={preset} budget={own.daily_total_usd} on={own.preset === preset.id} onChoose={() => onSave({ preset: preset.id })} />
					))}
				</div>
				<p className="cw-note">
					{presets.length === 0 ? t`Auf diesem Server gibt es noch keine Modelle. Füg unter „Modelle“ eins hinzu.` : t`Gilt für alle Agenten, denen du kein eigenes Modell gibst. Wer einen Kanal verwaltet, kann dort ein anderes wählen, und zum Reden nehmen manche ein schnelleres.`}
				</p>
			</fieldset>
			<nav aria-label={t`Einrichten`}>
				{ways.map((way) => (
					<button key={way.tab} type="button" className="cw-act" onClick={() => onTab(way.tab)}>
						<Icon name={way.icon} />
						<span className="min-w-0 flex-1 py-2">
							<span className="block">{way.label}</span>
							<span className="cw-label block truncate font-normal">{way.note}</span>
						</span>
						<Icon name="caret-right" className="h-4 w-4" />
					</button>
				))}
			</nav>
			<Toggle title={t`Alle Agenten hier anhalten`} note={t`Bricht ab, was gerade geschrieben wird, und lässt nichts Neues zu. Gilt nur für diesen Server.`} on={own.paused} onChange={(paused) => onSave({ paused })} />
			<Account key={own.key_tail} server={server} own={own} offered={offered} onAccount={onAccount} />
		</>
	);
}

function Today({ server, own }: { server: CrewServer; own: OwnAccount }) {
	const { data, error } = useLoaded(server.id, () => serverAiApi.spend(server.id, 1));
	const spent = data?.agent.reduce((sum, line) => sum + line.cost, 0) ?? 0;
	const percent = spentPercent(spent, own.daily_total_usd);
	return (
		<section>
			<p>
				<span className="text-4xl font-extrabold" style={{ fontStretch: '92%' }}>
					{data ? formatDollars(spent) : '…'}
				</span>
				<span className="cw-note">{` ${t`von ${formatDollars(own.daily_total_usd)} heute`}`}</span>
			</p>
			<div className="cw-bar mt-2" aria-hidden="true">
				{percent > 0 && <span style={{ width: `${percent}%` }} />}
			</div>
			{percent >= 100 && data && <p className="cw-note mt-2">{t`Für heute ist das Budget aufgebraucht. Mehr stellst du unter Limits ein, sonst geht es um Mitternacht weiter.`}</p>}
			<Problem text={error} />
		</section>
	);
}

function PresetCard({ preset: { id, model }, budget, on, onChoose }: { preset: Preset; budget: number; on: boolean; onChoose: () => void }) {
	const { title, note } = PRESETS[id];
	return (
		<label className="cw-choice">
			<input type="radio" name="preset" checked={on} onChange={onChoose} />
			<span className="min-w-0 flex-1">
				<span className="block font-semibold">{title}</span>
				<span className="cw-note block">{note}</span>
				<span className="mt-2 block font-semibold">{t`${formatCents(answerCents(model))} je Antwort`}</span>
				<span className="cw-label block">{[answersPerDay(model, budget), nameParts(model.name).short].filter(Boolean).join(' · ')}</span>
			</span>
		</label>
	);
}

/** The key at OpenRouter, another one, or back to what the superadmin offers */
function Account({ server, own, offered, onAccount }: { server: CrewServer; own: OwnAccount; offered: boolean; onAccount: () => void }) {
	const { session } = useCrew();
	const { data: key, error } = useLoaded(server.id, () => serverAiApi.key(server.id));
	const [step, setStep] = useState<'replace' | 'leave' | null>(null);
	const [problem, disconnect, busy] = useActionState(
		() =>
			attempt(async () => {
				await session.run(() => serverAiApi.disconnect(server.id));
				onAccount();
			}),
		null
	);
	const state = key && keyNote(key);
	return (
		<section className="cw-way">
			<h3 className="flex items-center gap-2 font-bold">
				<Icon name="key" />
				{t`Schlüssel …${own.key_tail}`}
			</h3>
			{state ? <p className={state.warn ? 'cw-problem' : 'cw-note'}>{state.text}</p> : error ? <Problem text={error} /> : <p className="cw-note">{t`Wird bei OpenRouter nachgesehen…`}</p>}
			<div className="flex flex-wrap gap-2">
				{key && (
					<a className="cw-btn" data-kind="plain" href={key.page} target="_blank" rel="noopener noreferrer">
						{t`Bei OpenRouter ansehen`}
						<Icon name="arrow-square-out" className="h-4 w-4" />
					</a>
				)}
				{offered && (
					<button type="button" className="cw-btn" data-kind="plain" aria-expanded={step === 'replace'} onClick={() => setStep(step === 'replace' ? null : 'replace')}>
						{t`Neu verbinden`}
					</button>
				)}
				<button type="button" className="cw-btn" data-kind="plain" aria-expanded={step === 'leave'} onClick={() => setStep(step === 'leave' ? null : 'leave')}>
					{t`Trennen`}
				</button>
			</div>
			{step === 'replace' && <ConnectAi server={server} onDone={onAccount} />}
			{step === 'leave' && (
				<div className="space-y-3">
					<p className="cw-note">{t`Der Schlüssel und deine Grenzen werden gelöscht, der Server nutzt wieder die KI des Betreibers. Deine Agenten, Modelle und Skills ruhen und sind wieder da, wenn du neu verbindest. Bei OpenRouter bleibt der Schlüssel bestehen, bis du ihn dort löschst.`}</p>
					<button type="button" className="cw-btn" data-kind="danger" disabled={busy} onClick={() => press(disconnect)}>
						{t`Trennen und zur KI des Betreibers`}
					</button>
					<Problem text={problem} />
				</div>
			)}
		</section>
	);
}

function Limits({ server, own, onSaved }: { server: CrewServer; own: OwnAccount; onSaved: (part: Partial<ServerLimits>) => void }) {
	const [total, setTotal] = useState(typed(own.daily_total_usd));
	const [user, setUser] = useState(typed(own.daily_user_usd));
	const [auto, setAuto] = useState(typed(own.auto_daily));
	const [zdr, setZdr] = useState(own.zdr_only);
	const [saved, setSaved] = useState(false);
	const numbers = [total, user, auto].map(readNumber);
	const [problem, save, busy] = useActionState(
		() =>
			attempt(async () => {
				const [daily_total_usd, daily_user_usd, auto_daily] = numbers.map((n) => n ?? 0);
				const next = { daily_total_usd, daily_user_usd, auto_daily: Math.round(auto_daily), zdr_only: zdr };
				await serverAiApi.save(server.id, next);
				onSaved(next);
				setSaved(true);
			}),
		null
	);
	/** Whoever goes on typing has something unsaved again */
	const typing = (set: (value: string) => void) => (value: string) => {
		set(value);
		setSaved(false);
	};
	return (
		<form className="space-y-6" onSubmit={submitTo(save)}>
			<section>
				<h3 className="cw-label">{t`Kosten pro Tag, in Dollar`}</h3>
				<NumberLine label={t`Alle zusammen`} value={total} onChange={typing(setTotal)} mode="decimal" />
				<NumberLine label={t`Je Mitglied, du ausgenommen`} value={user} onChange={typing(setUser)} mode="decimal" />
			</section>
			<section>
				<h3 className="cw-label">{t`Von selbst`}</h3>
				<NumberLine label={t`Selbstständige Nachrichten je Kanal und Tag, alle Agenten zusammen`} value={auto} onChange={typing(setAuto)} mode="numeric" />
			</section>
			<Toggle
				title={t`Nur Anbieter, die nichts speichern`}
				note={t`Ausgeschaltet dürfen Anbieter Nachrichten eine Weile aufheben. Zum Training nie.`}
				on={zdr}
				onChange={(on) => {
					setZdr(on);
					setSaved(false);
				}}
			/>
			<Problem text={problem} />
			<button type="submit" className="cw-btn w-full" data-kind="main" disabled={busy || numbers.includes(null)}>
				{t`Speichern`}
			</button>
			<p className="cw-note" role="status">
				{saved && !problem ? t`Gespeichert. Gilt ab sofort.` : ''}
			</p>
		</form>
	);
}
