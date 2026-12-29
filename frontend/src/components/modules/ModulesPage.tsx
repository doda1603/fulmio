import { plural, t } from '@lingui/core/macro';
import { useEffect, useState, useSyncExternalStore, type CSSProperties } from 'react';
import { authService, type User } from '$lib/authService';
import { createModuleSaver, type ModuleSaver, type SelectionState } from '$lib/moduleSaver';
import { activeCount, changedKeys, lockedModules, MODULE_ENTRIES, sectorGroups, type ModuleEntry, type ModuleKey, type SectorGroup } from '$lib/moduleSelection';
import { StillWhenClosed } from '$lib/react/StillWhenClosed';
import { fly, usePresence } from '$lib/react/transitions';
import { Icon } from '../ui/Icon';
import { ModuleCard } from './ModuleCard';
import css from './ModulesPage.module.css';
import { PowerCore } from './PowerCore';

type Status = SelectionState['sync'] | 'saved';

const STATUS_TEXT: Record<Status, string> = {
	idle: t`Synchron`,
	pending: t`Änderung erkannt`,
	saving: t`Überträgt …`,
	error: t`Nicht gespeichert`,
	saved: t`Gespeichert`
};

const flyToast = fly({ y: 16, duration: 180 });

function useModuleSaver(user: User | null): [SelectionState, ModuleSaver] {
	const enabled = user?.enabled_modules;
	const permissions = user?.module_permissions;
	const [saver] = useState(() => createModuleSaver(enabled, permissions, async (selection) => (await authService.updateEnabledModules(selection)).enabled_modules));
	useEffect(() => saver.receive(enabled, permissions), [saver, enabled, permissions]);
	useEffect(() => saver.leave, [saver]);
	return [useSyncExternalStore(saver.subscribe, saver.getState), saver];
}

/**
 * Module selection in neon look: stays dark in both themes. Every change is saved after a
 * short pause, "Alle an/aus" can be undone.
 */
export function ModulesPage({ user }: { user: User | null }) {
	const [state, saver] = useModuleSaver(user);
	const { draft, saved, permissions, sync, error, justSaved } = state;

	const groups = sectorGroups(permissions);
	const locked = lockedModules(permissions);
	const count = activeCount(draft, permissions);
	const unsaved = sync === 'error' ? [] : changedKeys(saved, draft, permissions);
	const status: Status = sync === 'idle' && justSaved ? 'saved' : sync;

	return (
		<main className={css.root}>
			<div className={css.scan} aria-hidden="true" />

			<header className={css.hero}>
				<div className={css.floor} aria-hidden="true" />
				<div className={`${css.wrap} relative`}>
					<p className={css.kicker}>
						<span className={css.prompt}>&gt;</span> fulmio://sys/module
						<span className={css.caret} aria-hidden="true" />
					</p>
					<h1 className={css.title}>
						<span className={css.titleText}>{t`Module`}</span>
						<span className={`${css.titleGhost} ${css.titleA}`} aria-hidden="true">
							{t`Module`}
						</span>
						<span className={`${css.titleGhost} ${css.titleB}`} aria-hidden="true">
							{t`Module`}
						</span>
					</h1>
					<p className={css.lead}>
						{user
							? t`Schalte ein, was in deinem Fulmio laufen soll, ${user.username}. Navigation und Dashboard folgen sofort, gespeichert wird von selbst.`
							: t`Schalte ein, was in deinem Fulmio laufen soll. Navigation und Dashboard folgen sofort, gespeichert wird von selbst.`}
					</p>

					<div className={css.console}>
						<PowerCore groups={groups} selection={draft} active={count.active} allowed={count.allowed} />
						<div className={css.actions}>
							<button type="button" className={css.btn} onClick={() => saver.setAll(true)} disabled={count.active === count.allowed}>
								<Icon name="power" className="h-4 w-4" />
								{t`Alle an`}
							</button>
							<button type="button" className={`${css.btn} ${css.btnGhost}`} onClick={() => saver.setAll(false)} disabled={count.active === 0}>
								<Icon name="plugs-connected" className="h-4 w-4" />
								{t`Alle aus`}
							</button>
							<span className={css.sync} data-state={status}>
								<span className={css.syncLed} aria-hidden="true" />
								{STATUS_TEXT[status]}
							</span>
						</div>
					</div>
				</div>
			</header>

			<div className={`${css.wrap} ${css.body}`}>
				{groups.map((group) => (
					<Sector key={group.sector.key} group={group} draft={draft} unsaved={unsaved} onToggle={saver.toggle} />
				))}
				{locked.length > 0 && <Locked modules={locked} />}
			</div>

			<p className="sr-only" aria-live="polite">
				{status === 'error' ? t`Nicht gespeichert: ${error ?? ''}` : justSaved ? t`Gespeichert` : ''}
			</p>

			<Toast status={status} state={state} onRetry={saver.flush} onRestore={saver.restore} />
		</main>
	);
}

interface SectorProps {
	group: SectorGroup;
	draft: SelectionState['draft'];
	unsaved: ModuleKey[];
	onToggle: (key: ModuleKey) => void;
}

function Sector({ group: { sector, modules }, draft, unsaved, onToggle }: SectorProps) {
	const titleId = `cy-sector-${sector.key}`;
	return (
		<section className={css.sector} style={{ '--hue': sector.hue } as CSSProperties} aria-labelledby={titleId}>
			<div className={css.sectorHead}>
				<span className={css.sectorNr} aria-hidden="true">
					{t`// Sektor ${sector.nr}`}
				</span>
				<h2 id={titleId} className={css.sectorTitle}>
					{sector.label}
				</h2>
				<span className={css.sectorLine} aria-hidden="true" />
				<span className={css.sectorCount}>
					{modules.filter((m) => draft[m.key]).length}/{modules.length}
					<span className="sr-only">{' '}{t`aktiv`}</span>
				</span>
			</div>
			<div className={css.grid}>
				{modules.map((module) => (
					<ModuleCard
						key={module.key}
						module={module}
						hue={sector.hue}
						on={draft[module.key]}
						pending={unsaved.includes(module.key)}
						index={MODULE_ENTRIES.indexOf(module)}
						onToggle={() => onToggle(module.key)}
					/>
				))}
			</div>
		</section>
	);
}

function Locked({ modules }: { modules: ModuleEntry[] }) {
	return (
		<details className={css.locked}>
			<summary>
				<Icon name="lock-key" className="h-4 w-4" />
				<span>
					{t`Gesperrt · ${plural(modules.length, { one: '# Modul', other: '# Module' })}`}
				</span>
				<Icon name="caret-down" className={`${css.lockedCaret} h-4 w-4`} />
			</summary>
			<p className={css.lockedNote}>{t`Diese Module schaltet ein Admin frei. Frag einfach nach, wenn du eins davon brauchst.`}</p>
			<ul>
				{modules.map((module) => (
					<li key={module.key}>
						<Icon name={module.glyph} className="h-5 w-5" />
						<span>
							<b>{module.name}</b> {module.tagline}
						</span>
					</li>
				))}
			</ul>
		</details>
	);
}

interface ToastProps {
	status: Status;
	state: SelectionState;
	onRetry: () => void;
	onRestore: () => void;
}

/** Notice at the bottom while something is pending, has just been saved or can be undone */
function Toast({ status, state: { error, justSaved, undo }, onRetry, onRestore }: ToastProps) {
	const visible = status !== 'idle' || justSaved || undo !== null;
	const [mounted, wrap] = usePresence(visible, flyToast);
	if (!mounted) return null;
	return (
		<div className={css.toastWrap} ref={wrap}>
			<StillWhenClosed open={visible}>
				<div className={css.toast} data-state={status}>
					<span className={css.syncLed} aria-hidden="true" />
					<span className={css.toastText}>
						{STATUS_TEXT[status]}
						{status === 'error' && error && <span className={css.toastError}> · {error}</span>}
					</span>
					{status === 'error' && (
						<button type="button" className={css.toastBtn} onClick={onRetry}>
							{t`Erneut`}
						</button>
					)}
					{undo && (
						<button type="button" className={css.toastBtn} onClick={onRestore}>
							<Icon name="arrow-counter-clockwise" className="h-4 w-4" />
							{t`${undo.label} zurück`}
						</button>
					)}
				</div>
			</StillWhenClosed>
		</div>
	);
}
