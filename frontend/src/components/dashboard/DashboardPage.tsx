import { t } from '@lingui/core/macro';
import { startTransition, useActionState, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { authService, type User } from '$lib/authService';
import { buildTodayHints, greetingFor, timeOfDayCelestial, timeOfDayScene } from '$lib/dashboardInsights';
import { canSee, DEFAULT_ORDER, gridWidgets, moveByStep, moveWidget, parseOrder, type WidgetId } from '$lib/dashboardLayout';
import { createDashboardLoader, type DashboardState } from '$lib/dashboardLoader';
import { weatherNow } from '$lib/dashboardWeather';
import { failureOf } from '$lib/react/errors';
import { useReducedMotion } from '$lib/react/reducedMotion';
import { StillWhenClosed } from '$lib/react/StillWhenClosed';
import { fly, usePresence } from '$lib/react/transitions';
import { useFlip } from '$lib/react/useFlip';
import { Icon } from '../ui/Icon';
import { PageLink } from '../ui/PageLink';
import { DashboardHero, type PlaceWeather, type WeatherGap } from './DashboardHero';
import css from './DashboardPage.module.css';
import { TodayRail } from './TodayRail';
import { WidgetGrid } from './WidgetGrid';

interface Props {
	user: User | null;
	/** Goes on by the minute, for the greeting, the sky and the curve. */
	now: Date;
}

const FLIP_MS = 220;
const flyBar = fly({ y: 16, duration: 180 });

export function DashboardPage({ user, now }: Props) {
	const showWeather = canSee(user, 'weather');
	const [state, load] = useDashboard(showWeather);
	const weather = showWeather ? placeWeather(state, now) : null;

	const grid = useRef<HTMLDivElement>(null);
	const measure = useFlip(grid, useReducedMotion() ? 0 : FLIP_MS);
	const { order, editing, setEditing, arrange, save, saving, failed } = useOrder(user, measure);
	const widgets = gridWidgets(order, user);

	function step(id: WidgetId, by: 1 | -1) {
		const next = moveByStep(order, widgets, id, by);
		arrange(() => next);
		save(next);
	}

	function reset() {
		arrange(() => [...DEFAULT_ORDER]);
		save(DEFAULT_ORDER);
	}

	return (
		<main className={`${css.main} ${editing ? css.mainEditing : ''}`}>
			<div className={css.wrap}>
				<DashboardHero
					greeting={greetingFor(now.getHours())}
					username={user?.username}
					now={now}
					scene={weather?.scene ?? timeOfDayScene(now)}
					celestial={weather?.celestial ?? timeOfDayCelestial(now)}
					weather={weather}
					gap={gapOf(state, showWeather)}
					warnings={showWeather ? state.warnings : []}
					onRetry={load}
				/>

				<TodayRail hints={buildTodayHints(state.data, now)} />

				<section className={css.section} aria-labelledby="dashboard-modules">
					<div className={css.sectionHead}>
						<div className={css.sectionId}>
							<span className={css.kicker}>{`// ${t`Module`}`}</span>
							<h2 id="dashboard-modules" className={css.sectionTitle}>
								{t`Deine Module`}
							</h2>
						</div>
						<span className={css.sectionLine} aria-hidden="true" />
						<span className={css.sectionCount} aria-hidden="true">
							{String(widgets.length).padStart(2, '0')}
						</span>
						<button type="button" onClick={() => setEditing(!editing)} aria-pressed={editing} className={`cy-btn cy-btn-sm ${editing ? '' : 'cy-btn-ghost'}`}>
							<Icon name={editing ? 'check' : 'squares-four'} className="h-4 w-4" />
							{editing ? t`Fertig` : t`Anordnen`}
						</button>
					</div>

					{state.failed && (
						<div className={css.alert} role="status">
							<span>{t`Daten konnten nicht geladen werden`}</span>
							<button type="button" onClick={load} className={css.alertBtn}>
								{t`Erneut versuchen`}
							</button>
						</div>
					)}

					{widgets.length > 0 ? (
						<WidgetGrid
							widgets={widgets}
							editing={editing}
							data={state.data}
							onMove={(id, target) => arrange((now) => moveWidget(now, id, target))}
							onStep={step}
							onCommit={() => save(order)}
							ref={grid}
						/>
					) : (
						<PageLink href="/modules" className={css.empty}>
							<span>{t`Module auswählen`}</span>
							<Icon name="arrow-right" className="h-4 w-4" />
						</PageLink>
					)}
				</section>
			</div>

			<EditBar open={editing} saving={saving} failed={failed} onReset={reset} onDone={() => setEditing(false)} />
		</main>
	);
}

function useDashboard(showWeather: boolean): [DashboardState, () => void] {
	const [loader] = useState(createDashboardLoader);
	useEffect(() => loader.start(showWeather), [loader, showWeather]);
	return [useSyncExternalStore(loader.subscribe, loader.getState), loader.load];
}

function placeWeather({ weather, consensusHours }: DashboardState, now: Date): PlaceWeather | null {
	if (!weather) return null;
	return { ...weatherNow(weather.data, now, consensusHours), place: weather.locationName, timeZone: weather.data.location.timezone };
}

function gapOf({ weatherLoading, weatherFailed }: DashboardState, showWeather: boolean): WeatherGap {
	if (!showWeather) return 'off';
	if (weatherLoading) return 'loading';
	return weatherFailed ? 'failed' : 'no-place';
}

/** The order of the cards. While someone arranges them it is the one on screen, otherwise that of the account. */
function useOrder(user: User | null, beforeChange: () => void) {
	const stored = parseOrder(user?.dashboard_widget_order);
	const [draft, setDraft] = useState(stored);
	const [editing, setEditing] = useState(false);
	const [failed, send, saving] = useActionState(
		async (_: boolean, next: readonly WidgetId[]) => (await failureOf(() => authService.updateDashboardOrder(next.join(',')), t`nicht gespeichert`)) !== null,
		false
	);
	const order = editing || saving ? draft : stored;

	return {
		order,
		editing,
		setEditing(next: boolean) {
			setDraft(order);
			setEditing(next);
		},
		arrange(change: (now: WidgetId[]) => WidgetId[]) {
			beforeChange();
			setDraft(change);
		},
		save: (next: readonly WidgetId[]) => startTransition(() => send(next)),
		saving,
		failed
	};
}

interface EditBarProps {
	open: boolean;
	saving: boolean;
	failed: boolean;
	onReset: () => void;
	onDone: () => void;
}

/** Floats above the navigation while the cards are arranged. */
function EditBar({ open, saving, failed, onReset, onDone }: EditBarProps) {
	const [mounted, wrap] = usePresence(open, flyBar);
	if (!mounted) return null;
	return (
		<div className={css.editbarWrap} ref={wrap}>
			<StillWhenClosed open={open}>
				<div className={css.editbar}>
					<p className={css.editbarStatus} aria-live="polite">
						{saving ? t`Speichert …` : failed ? <span className={css.editbarError}>{t`Nicht gespeichert`}</span> : t`Karten ziehen oder Griff mit Pfeiltasten bewegen`}
					</p>
					{failed && !saving && <span className={`${css.editbarError} ${css.editbarErrorSm}`}>{t`Nicht gespeichert`}</span>}
					<PageLink href="/modules" className={css.editbtn}>
						{t`Module`}
					</PageLink>
					<button type="button" onClick={onReset} disabled={saving} className={css.editbtn}>
						<Icon name="arrow-counter-clockwise" className="h-4 w-4" />
						{t`Zurücksetzen`}
					</button>
					<button type="button" onClick={onDone} className={`${css.editbtn} ${css.editbtnPrimary}`}>
						{t`Fertig`}
					</button>
				</div>
			</StillWhenClosed>
		</div>
	);
}
