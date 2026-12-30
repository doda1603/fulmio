import { plural, t } from '@lingui/core/macro';
import { useActionState, useOptimistic, type ReactNode } from 'react';
import type { CrewApi } from '$lib/crew/api';
import { filterLine } from '$lib/crew/filter';
import type { CrewView } from '$lib/crew/session';
import type { IconName } from '$lib/icons/glyphs';
import { usePushDevice } from '$lib/push/usePushDevice';
import { SheetBody, SheetHeader } from '../ui/BottomSheet';
import { Icon } from '../ui/Icon';
import { useCrew, useKeyring } from './context';
import { Face } from './Face';
import { KEYS_STATUS } from './Keys';
import { attempt, press, Problem, Switch } from './parts';

/** One thing to set or to look at. `hot` waits for this account. */
function Entry({ icon, title, note, count = 0, hot = false, onClick }: { icon: IconName; title: string; note?: string; count?: number; hot?: boolean; onClick: () => void }) {
	return (
		<li>
			<button type="button" className="cw-entry" onClick={onClick}>
				<Icon name={icon} />
				<span className="min-w-0 flex-1">
					<span className="block">{title}</span>
					{note && <span className="cw-label block font-normal">{note}</span>}
				</span>
				{count > 0 && (
					<span className="cw-count" data-hot={hot || undefined}>
						{count}
					</span>
				)}
				<Icon name="caret-right" className="h-4 w-4" />
			</button>
		</li>
	);
}

function Section({ title, children }: { title: string; children: ReactNode }) {
	return (
		<section className="pt-4">
			<h2 className="cw-label px-3 pb-1.5">{title}</h2>
			<ul className="cw-entries">{children}</ul>
		</section>
	);
}

/** One switch for both directions: whoever does not show it does not see it of others either. */
function Both({ icon, title, note, on, save }: { icon: IconName; title: string; note: string; on: boolean; save: (api: CrewApi, on: boolean) => Promise<unknown> }) {
	const { session } = useCrew();
	const [shown, show] = useOptimistic(on);
	const [problem, turn] = useActionState((_: string | null, next: boolean) => {
		show(next);
		return attempt(() => session.run((api) => save(api, next)));
	}, null);
	return (
		<li>
			<div className="cw-entry">
				<Icon name={icon} />
				<span className="min-w-0 flex-1">
					<span className="block">{title}</span>
					<span className="cw-label block font-normal">{note}</span>
				</span>
				<Switch on={shown} label={title} onChange={(next) => press(() => turn(next))} />
			</div>
			<Problem text={problem} />
		</li>
	);
}

/** Everything about the own account in Crew, wherever it stands. */
function Entries({ view, onManage }: { view: CrewView; onManage: () => void }) {
	const { open } = useCrew();
	const { way } = usePushDevice();
	const { status } = useKeyring();
	const superadmin = !!view.me?.superadmin;
	if (view.status !== 'ready') return null;
	return (
		<>
			<Section title={t`Einstellungen`}>
				{way !== null && <Entry icon={way === 'on' ? 'bell' : 'bell-slash'} title={t`Benachrichtigungen`} note={way === 'on' ? t`Auf diesem Gerät an` : t`Auf diesem Gerät aus`} onClick={() => open({ kind: 'push' })} />}
				<Entry icon="eye-slash" title={t`Filter`} note={filterLine(view.filter)} onClick={() => open({ kind: 'filter' })} />
				<Both icon="keyboard" title={t`Zeigen, dass ich tippe`} note={t`Auch, dass ich aufnehme. Gilt in beide Richtungen`} on={view.showsTyping} save={(api, on) => api.setTyping(on)} />
				<Both icon="checks" title={t`Zeigen, was ich gelesen habe`} note={t`Zu zweit, mit zwei Häkchen. Gilt in beide Richtungen`} on={view.showsReads} save={(api, on) => api.setReads(on)} />
			</Section>
			<Section title={t`Sicherheit`}>
				{status !== 'off' && <Entry icon="key" title={t`Verschlüsselung`} note={KEYS_STATUS[status]} onClick={() => open({ kind: 'keys' })} />}
				<Entry icon="prohibit" title={t`Blockierte Personen`} count={view.blocked.length} onClick={() => open({ kind: 'blocked' })} />
				{view.reports > 0 && <Entry icon="flag" title={t`Deine Meldungen`} count={view.reportNews} hot onClick={() => open({ kind: 'my-reports' })} />}
			</Section>
			{(view.images || superadmin || view.agentsPerUser > 0) && (
				<Section title={t`Verwalten`}>
					{view.images && <Entry icon="hard-drives" title={t`Mein Speicher`} note={t`Bilder und Dateien, die du geschickt hast`} onClick={() => open({ kind: 'storage' })} />}
					{!superadmin && view.agentsPerUser > 0 && <Entry icon="robot" title={t`Deine Agenten`} onClick={() => open({ kind: 'own-agents' })} />}
					{superadmin && <Entry icon="gear-six" title={t`Verwaltung`} note={view.openReports > 0 ? plural(view.openReports, { one: '# offene Meldung', other: '# offene Meldungen' }) : t`Meldungen, Agenten, Modelle, Limits und Kosten`} count={view.openReports} hot onClick={onManage} />}
				</Section>
			)}
		</>
	);
}

/** On a phone: the third tab */
export function YouPage({ view, onManage }: { view: CrewView; onManage: () => void }) {
	const { me } = useCrew();
	return (
		<div className="cw-scroll px-3 pb-6">
			<div className="flex flex-col items-center gap-2 pt-1 text-center">
				<Face id={me.id} name={me.name} size={72} />
				<h1 className="max-w-full truncate text-xl font-extrabold">{me.name}</h1>
			</div>
			<Entries view={view} onManage={onManage} />
		</div>
	);
}

/** With more room: behind the own name below the lists */
export function YouSheet({ view, onManage }: { view: CrewView; onManage: () => void }) {
	const { me } = useCrew();
	return (
		<>
			<SheetHeader title={me.name} description={t`Dein Konto in Crew`} />
			<SheetBody>
				<Entries view={view} onManage={onManage} />
			</SheetBody>
		</>
	);
}
