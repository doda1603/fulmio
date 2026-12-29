import { plural, t } from '@lingui/core/macro';
import { useActionState, useState, type ReactNode } from 'react';
import { adminApi, readNumber, type AdminSetup, type CrewSettings, type LimitRow } from '$lib/crew/adminApi';
import { problemOf } from '$lib/crew/api';
import { submitTo } from '$lib/react/submitTo';
import { useLoaded } from '$lib/react/useLoaded';
import { Toggle } from './AgentFields';
import { AdminReports } from './AdminReports';
import { AdminStorage } from './AdminStorage';
import { useCrew } from './context';
import { Costs, ManageFrame, NumberLine, typed } from './Manage';
import { Agents } from './ManageAgents';
import { Models } from './ManageModels';
import { SharedSkills } from './ManageSkills';
import { attempt, press, Problem } from './parts';

export type AdminTab = 'meldungen' | 'agenten' | 'skills' | 'modelle' | 'limits' | 'kosten' | 'speicher';

const TABS: { id: AdminTab; label: string }[] = [
	{ id: 'meldungen', label: t({ message: 'Meldungen', context: 'to the operator' }) },
	{ id: 'agenten', label: t`Agenten` },
	{ id: 'skills', label: t`Skills` },
	{ id: 'modelle', label: t`Modelle` },
	{ id: 'limits', label: t`Limits` },
	{ id: 'kosten', label: t`Kosten` },
	{ id: 'speicher', label: t`Speicher` }
];

/** Whoever comes in with another word in the address starts with the agents. */
export const adminTab = (value: string | null): AdminTab | null => (value === null ? null : (TABS.find((t) => t.id === value)?.id ?? 'agenten'));

/** Settings of the superadmin, in place of the chat. The server checks the right with every request. `waiting`: reports without a decision. */
export function Admin({ tab, waiting, back, onTab }: { tab: AdminTab; waiting: number; back: ReactNode; onTab: (tab: AdminTab) => void }) {
	const [round, setRound] = useState(0);
	const { data, error } = useLoaded(`setup-${round}`, () => adminApi.setup());
	const reload = () => setRound((n) => n + 1);
	return (
		<ManageFrame title={t`Verwaltung`} tabs={TABS} tab={tab} back={back} onTab={onTab}>
			<Problem text={error} />
			{data && !data.ready && tab !== 'meldungen' && (
				<p className="cw-problem">{t`Auf dem Server fehlt OPENROUTER_API_KEY. Bis dahin antwortet kein Agent.`}</p>
			)}
			{data && tab === 'agenten' && <Agents setup={data} api={adminApi} substitute={NO_SUBSTITUTE} others={t`Nutzer`} owners={data.owners} onChange={reload} />}
			{data && tab === 'skills' && <SharedSkills setup={data} api={adminApi} scope={t`in allen Kanälen`} onChange={reload} />}
			{data && tab === 'modelle' && (
				<Models
					setup={data}
					api={adminApi}
					intro={t`Mit diesen Modellen dürfen Agenten arbeiten. Eingeschaltete können Nutzer selbst wählen, mehr sehen sie nicht.`}
					choosers={t`Nutzer`}
					uses={usesOf(data)}
					onChange={reload}
				/>
			)}
			{data && tab === 'limits' && <Limits key={round} setup={data} onChange={reload} />}
			{tab === 'kosten' && <Costs source="app" load={adminApi.spend} note={ownPayers(data)} />}
			{tab === 'meldungen' && <AdminReports waiting={waiting} />}
			{tab === 'speicher' && <AdminStorage />}
			{!data && !error && tab !== 'kosten' && tab !== 'speicher' && tab !== 'meldungen' && (
				<p className="cw-note" role="status">
					{t`Wird geladen…`}
				</p>
			)}
		</ManageFrame>
	);
}

const NO_SUBSTITUTE = { title: t`Keiner`, note: t`Dann antwortet er so lange nicht.` };

/** Agents of users fall back to the usual model */
function usesOf({ agents, settings }: AdminSetup) {
	const ids = [settings.agent_model, ...agents.filter((a) => !a.owner_id).flatMap((a) => [a.model_id, a.fallback_id, a.voice_model_id])].filter(Boolean);
	return new Map(ids.map((id) => [id, { text: t`in Gebrauch`, fixed: true }]));
}

/** Their costs are not on this page, somebody could wonder */
const ownPayers = (setup: AdminSetup | null) => (setup?.own_keys_servers ? t`Was Server mit eigenem OpenRouter-Konto verbrauchen, zahlen ihre Besitzer. Es steht hier nicht.` : undefined);

// ---- Limits

function Limits({ setup, onChange }: { setup: AdminSetup; onChange: () => void }) {
	const { settings } = setup;
	const [paused, setPaused] = useState(settings.paused);
	const [zdr, setZdr] = useState(settings.zdr_only);
	const [total, setTotal] = useState(typed(settings.daily_total_usd));
	const [user, setUser] = useState(typed(settings.daily_user_usd));
	const [others, setOthers] = useState(String(settings.others_auto_daily));
	const [channels, setChannels] = useState(String(settings.channels_per_user));
	const [agents, setAgents] = useState(String(settings.agents_per_user));
	const [model, setModel] = useState(settings.agent_model);
	const [internet, setInternet] = useState(settings.agent_internet);
	const [ownKeys, setOwnKeys] = useState(settings.own_keys);
	const numbers = [total, user, others, channels, agents].map(readNumber);
	const [problem, save, busy] = useActionState(
		(_: string | null, change: Partial<CrewSettings>) =>
			attempt(async () => {
				const [daily_total_usd, daily_user_usd, others_auto_daily, channels_per_user, agents_per_user] = numbers.map((n) => n ?? 0);
				await adminApi.saveSettings({
					paused, zdr_only: zdr, daily_total_usd, daily_user_usd, others_auto_daily: Math.round(others_auto_daily), channels_per_user: Math.round(channels_per_user),
					agents_per_user: Math.round(agents_per_user), agent_model: model, agent_internet: internet, own_keys: ownKeys, ...change
				});
				onChange();
			}),
		null
	);
	return (
		<>
			<Toggle
				title={t`Alle Agenten anhalten`}
				note={t`Bricht ab, was gerade geschrieben wird, und lässt nichts Neues zu. Wirkt sofort.`}
				on={paused}
				onChange={(next) => {
					setPaused(next);
					press(() => save({ paused: next }));
				}}
			/>
			<form onSubmit={submitTo(() => save({}))}>
				<h3 className="cw-label">{t`Kosten pro Tag, in Dollar`}</h3>
				<NumberLine label={t`Alle zusammen`} value={total} onChange={setTotal} mode="decimal" />
				<NumberLine label={t`Je Nutzer, du ausgenommen`} value={user} onChange={setUser} mode="decimal" />
				<h3 className="cw-label pt-6">{t`Kanäle anderer Nutzer`}</h3>
				<NumberLine label={t`Selbstständige Nachrichten je Kanal und Tag, alle Agenten zusammen`} value={others} onChange={setOthers} mode="numeric" />
				<NumberLine label={t`Eigene Kanäle je Nutzer`} value={channels} onChange={setChannels} mode="numeric" />
				<h3 className="cw-label pt-6">{t`Eigene Agenten der Nutzer`}</h3>
				<NumberLine label={t`Wie viele je Nutzer, 0 schaltet sie ab`} value={agents} onChange={setAgents} mode="numeric" />
				<label className="cw-line max-md:flex-wrap">
					<span className="min-w-0 flex-1 max-md:basis-full">{t`Übliches Modell, solange niemand ein anderes wählt`}</span>
					<select className="cw-input md:!w-auto md:max-w-[45%]" value={model} onChange={(event) => setModel(event.target.value)}>
						<option value="">{t`Das erste wählbare`}</option>
						{setup.models.map((m) => (
							<option key={m.id} value={m.id}>
								{m.name}
							</option>
						))}
					</select>
				</label>
				<div className="pt-5">
					<Toggle title={t`Eigene Agenten dürfen ins Internet`} note={t`Ausgeschaltet sucht keiner von ihnen, auch wenn sein Besitzer es will.`} on={internet} onChange={setInternet} />
				</div>
				<div className="py-5">
					<Toggle title={t`Server dürfen ein eigenes OpenRouter-Konto nutzen`} note={ownKeysNote(setup)} on={ownKeys} onChange={setOwnKeys} />
				</div>
				<div className="pb-5">
					<Toggle title={t`Nur Anbieter, die nichts speichern`} note={t`Ausgeschaltet gibt es mehr Modelle, ihre Anbieter dürfen Nachrichten dann eine Weile aufheben. Zum Training nie.`} on={zdr} onChange={setZdr} />
				</div>
				<Problem text={problem} />
				<button type="submit" className="cw-btn mt-2 w-full" data-kind="main" disabled={busy || numbers.includes(null)}>
					{t`Speichern`}
				</button>
			</form>
			<section>
				<h3 className="cw-label pb-1">{t`Selbstständige Nachrichten pro Tag, je Agent und Kanal`}</h3>
				<p className="cw-note">{t`Leer gilt die Zahl des Agenten.`}</p>
				{setup.limits.length === 0 && <p className="cw-note pt-3">{t`Noch gehört kein Agent fest zu einem Kanal.`}</p>}
				<ul>
					{setup.limits.map((row) => (
						<LimitLine key={`${row.channel_id}-${row.agent_id}`} row={row} />
					))}
				</ul>
			</section>
		</>
	);
}

function ownKeysNote({ own_keys_ready, own_keys_servers }: AdminSetup): string {
	if (!own_keys_ready) return t`Dafür fehlt auf dem Server CREW_KEY_SECRET. Bis dahin geht es nicht.`;
	const now = own_keys_servers === 0 ? t`Noch tut es keiner.` : plural(own_keys_servers, { one: 'Gerade tut es einer.', other: 'Gerade tun es #.' });
	return t`Ihr Besitzer zahlt dann selbst und setzt eigene Grenzen, dein Budget bleibt unberührt. ${now} Ausgeschaltet schweigen die Agenten dort, bis er zu deiner KI wechselt.`;
}

/** Saves when the field is left, like the numbers in a table. */
function LimitLine({ row }: { row: LimitRow }) {
	const { complain } = useCrew();
	const [text, setText] = useState(row.limit === null ? '' : String(row.limit));
	const [saved, setSaved] = useState(text);
	async function save() {
		const value = text.trim() === '' ? null : readNumber(text);
		if (text === saved) return;
		if (text.trim() !== '' && value === null) {
			setText(saved);
			return;
		}
		await adminApi.setLimit(row.channel_id, row.agent_id, value === null ? null : Math.round(value)).then(
			() => setSaved(text),
			(error) => {
				setText(saved);
				complain(problemOf(error));
			}
		);
	}
	return (
		<li className="cw-line">
			<div className="min-w-0 flex-1">
				<p className="truncate font-semibold">{t`${row.agent_name} in #${row.channel_name}`}</p>
				<p className="cw-label truncate">{[row.owner_name, row.mode === 'listen' ? t`hört mit` : t`antwortet auf @`, t`heute ${row.today}`].join(' · ')}</p>
			</div>
			<input
				className="cw-input cw-number"
				inputMode="numeric"
				aria-label={t`Limit für ${row.agent_name} in ${row.channel_name}`}
				placeholder={String(row.default)}
				value={text}
				onChange={(event) => setText(event.target.value)}
				onBlur={() => void save()}
				onKeyDown={(event) => event.key === 'Enter' && event.currentTarget.blur()}
			/>
		</li>
	);
}
