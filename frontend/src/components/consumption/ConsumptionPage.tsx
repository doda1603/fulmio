import { Trans } from '@lingui/react/macro';
import { plural, t } from '@lingui/core/macro';
import { useEffect, useRef, useState, type MouseEvent } from 'react';
import {
	exportLocationCSV,
	getLocationOverview,
	getLocations,
	METER_TYPE_COLORS,
	METER_TYPE_ICONS,
	METER_TYPE_LABELS,
	type ConsumptionLocation,
	type ConsumptionMeter,
	type MeterOverview,
	type MeterType
} from '$lib/consumptionService';
import { daysSince, fmtEuro, fmtNum, relativeDay, STALE_READING_DAYS } from '$lib/consumptionFormat';
import { failureOf } from '$lib/react/errors';
import { useLoaded } from '$lib/react/useLoaded';
import { BottomSheet, SheetBody, SheetHeader } from '../ui/BottomSheet';
import { PageLink } from '../ui/PageLink';
import { ActionMenu } from './ActionMenu';
import { LocationSheet } from './LocationSheet';
import { LocationTypeDetail } from './LocationTypeDetail';
import { MeterCard } from './MeterCard';
import { MeterDetail } from './MeterDetail';
import { MeterFormSheet } from './MeterFormSheet';
import { ReadingSheet } from './ReadingSheet';
import { btnPrimary, card, cardTitle, METER_TYPE_TINT, type MeterTab } from './ui';

/** Sets or (with null) removes query parameters. `replace` leaves no history entry and keeps the scroll position. */
export type Navigate = (params: Record<string, string | null>, replace?: boolean) => void;

interface Props {
	/** Query of the page: ?ort=<location>&zaehler=<meter>&tab=<tab> */
	search: string;
	navigate: Navigate;
}

const LAST_LOCATION_KEY = 'consumption_last_location';
const TYPE_ORDER: MeterType[] = ['electricity', 'water', 'gas', 'heat', 'other'];
const NO_LOCATIONS: ConsumptionLocation[] = [];

function storedLocation(): string | null {
	try {
		return localStorage.getItem(LAST_LOCATION_KEY);
	} catch {
		return null;
	}
}

function storeLocation(id: string | null): void {
	try {
		if (id) localStorage.setItem(LAST_LOCATION_KEY, id);
		else localStorage.removeItem(LAST_LOCATION_KEY);
	} catch {
		// storage unavailable — the URL still carries the choice
	}
}

function tabOf(raw: string | null): MeterTab {
	return raw === 'readings' || raw === 'solar' || raw === 'prices' ? raw : 'overview';
}

/** Expected cost per month for each kind of meter that has a price. */
function monthlyCosts(meters: MeterOverview[]): { type: MeterType; monthly: number }[] {
	return TYPE_ORDER.map((type) => ({
		type,
		monthly: meters.filter((o) => o.meter.meter_type === type).reduce((sum, o) => sum + (o.prediction?.estimated_yearly_cost ?? 0), 0) / 12
	})).filter((c) => c.monthly > 0);
}

/** A click that should open a new tab or window is the browser's business. */
function isPlainClick(e: MouseEvent): boolean {
	return !(e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0);
}

export function ConsumptionPage({ search, navigate }: Props) {
	// Bumped after every change, everything on the page loads again.
	const [version, setVersion] = useState(0);
	const [lastLocationId, setLastLocationId] = useState(storedLocation);
	const [exportError, setExportError] = useState<string | null>(null);
	const [notice, showNotice] = useNotice();

	const [readingSheet, setReadingSheet] = useState<{ open: boolean; meters: ConsumptionMeter[] }>({ open: false, meters: [] });
	const [meterForm, setMeterForm] = useState<{ open: boolean; meter: ConsumptionMeter | null }>({ open: false, meter: null });
	const [locationForm, setLocationForm] = useState<{ open: boolean; location: ConsumptionLocation | null }>({ open: false, location: null });
	const [locationPicker, setLocationPicker] = useState(false);

	const loadedLocations = useLoaded(String(version), getLocations);
	const locations = loadedLocations.data ?? NO_LOCATIONS;

	const query = new URLSearchParams(search);
	const meterId = query.get('zaehler');
	const selectedMeter = (meterId && locations.flatMap((l) => l.meters ?? []).find((m) => m.id === meterId)) || null;
	const wantedLocation = selectedMeter?.location_id ?? query.get('ort') ?? lastLocationId;
	const location = locations.find((l) => l.id === wantedLocation) ?? locations[0] ?? null;
	const locationId = location?.id ?? null;

	const overview = useLoaded(
		`${locationId}/${version}`,
		async () => ({ locationId, meters: locationId ? ((await getLocationOverview(locationId)).meters ?? []) : [] }),
		t`Fehler beim Laden der Übersicht`
	);
	const current = overview.data?.locationId === locationId ? overview.data.meters : [];
	const error = exportError ?? loadedLocations.error ?? overview.error;

	// Kept here and not in the overview, so both are as they were after a look at a meter.
	const [showArchived, setShowArchived] = useState(false);
	const [chosenType, setChosenType] = useState<MeterType | null>(null);
	const presentTypes = TYPE_ORDER.filter((t) => current.some((o) => o.meter.meter_type === t));
	const activeType = chosenType && presentTypes.includes(chosenType) ? chosenType : (presentTypes[0] ?? null);
	// A type that is gone is forgotten and does not come back with the next location.
	if (activeType !== chosenType) setChosenType(activeType);

	// Detail was opened from the overview, so "back" can pop that history entry.
	const pushedDetail = useRef(false);
	useEffect(() => {
		if (!meterId) pushedDetail.current = false;
	}, [meterId]);

	function openMeter(id: string, tab: MeterTab | null = null): void {
		pushedDetail.current = true;
		navigate({ ort: locationId, zaehler: id, tab });
	}

	function closeMeter(): void {
		if (pushedDetail.current) {
			pushedDetail.current = false;
			history.back();
		} else {
			navigate({ zaehler: null, tab: null }, true);
		}
	}

	function selectLocation(id: string): void {
		setLocationPicker(false);
		storeLocation(id);
		navigate({ ort: id, zaehler: null, tab: null }, true);
	}

	function refresh(message?: string): void {
		if (message) showNotice(message);
		setExportError(null);
		setVersion((v) => v + 1);
	}

	async function handleExport(): Promise<void> {
		if (location) setExportError(await failureOf(() => exportLocationCSV(location.id), t`Export fehlgeschlagen`));
	}

	const addMeter = () => setMeterForm({ open: true, meter: null });
	const addLocation = () => setLocationForm({ open: true, location: null });
	const closeMeterForm = () => setMeterForm({ open: false, meter: null });
	const closeLocationForm = () => setLocationForm({ open: false, location: null });
	const openReading = (meters: ConsumptionMeter[]) => setReadingSheet({ open: true, meters });
	const closeReading = () => setReadingSheet({ open: false, meters: [] });

	return (
		<>
			<main className="min-h-screen bg-gradient-to-br from-amber-50 via-orange-50 to-yellow-50 pb-24 transition-colors duration-300 dark:from-gray-950 dark:via-gray-900 dark:to-gray-950">
				<div className="mx-auto max-w-3xl px-4 py-4 sm:py-8">
					{error && (
						<div className="mb-4 flex items-start justify-between gap-3 rounded-2xl bg-red-50 p-3 text-sm text-red-700 dark:bg-red-900/20 dark:text-red-400" role="alert">
							<span>{error}</span>
							<button type="button" className="font-semibold underline" onClick={() => refresh()}>
								{t`Neu laden`}
							</button>
						</div>
					)}

					{loadedLocations.pending && !loadedLocations.data ? (
						<div className="space-y-4" aria-label={t`Lade Verbrauchstracker`}>
							<div className="h-40 animate-pulse rounded-3xl bg-white/70 dark:bg-gray-800/60" />
							<div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
								<div className="h-36 animate-pulse rounded-3xl bg-white/70 dark:bg-gray-800/60" />
								<div className="h-36 animate-pulse rounded-3xl bg-white/70 dark:bg-gray-800/60" />
							</div>
						</div>
					) : !location ? (
						<FirstRun onStart={addLocation} />
					) : selectedMeter ? (
						<MeterDetail
							key={selectedMeter.id}
							meter={selectedMeter}
							tab={tabOf(query.get('tab'))}
							backLabel={location.name}
							onTab={(tab) => navigate({ tab: tab === 'overview' ? null : tab }, true)}
							onBack={closeMeter}
							onEdit={() => setMeterForm({ open: true, meter: selectedMeter })}
							onChanged={refresh}
						/>
					) : (
						<LocationOverview
							location={location}
							meters={current}
							loading={overview.pending}
							version={version}
							types={presentTypes}
							activeType={activeType}
							onType={setChosenType}
							showArchived={showArchived}
							onShowArchived={setShowArchived}
							onPickLocation={() => setLocationPicker(true)}
							onEditLocation={() => setLocationForm({ open: true, location })}
							onAddLocation={addLocation}
							onAddMeter={addMeter}
							onExport={handleExport}
							onOpenMeter={openMeter}
							onRead={openReading}
						/>
					)}
				</div>
			</main>

			<BottomSheet open={locationPicker} onClose={() => setLocationPicker(false)}>
				<SheetHeader title={t`Standort wählen`} />
				<SheetBody>
					<LocationPicker
						locations={locations}
						selectedId={locationId}
						onSelect={selectLocation}
						onAdd={() => {
							setLocationPicker(false);
							addLocation();
						}}
					/>
				</SheetBody>
			</BottomSheet>

			<ReadingSheet
				open={readingSheet.open}
				meters={readingSheet.meters}
				predictions={Object.fromEntries(current.map((o) => [o.meter.id, o.prediction]))}
				onClose={closeReading}
				onSaved={(message) => {
					closeReading();
					refresh(message);
				}}
			/>

			{location && (
				<MeterFormSheet
					open={meterForm.open}
					meter={meterForm.meter}
					locationId={location.id}
					locations={locations}
					onClose={closeMeterForm}
					onSaved={(meter, message) => {
						closeMeterForm();
						refresh(message);
						if (!meterForm.meter) openMeter(meter.id);
					}}
					onDeleted={() => {
						closeMeterForm();
						refresh(t`Zähler gelöscht`);
						if (meterId) navigate({ zaehler: null, tab: null }, true);
					}}
				/>
			)}

			<LocationSheet
				open={locationForm.open}
				location={locationForm.location}
				onClose={closeLocationForm}
				onSaved={(saved, message) => {
					closeLocationForm();
					refresh(message);
					selectLocation(saved.id);
				}}
				onDeleted={() => {
					closeLocationForm();
					storeLocation(null);
					setLastLocationId(null);
					refresh(t`Standort gelöscht`);
					navigate({ ort: null, zaehler: null, tab: null }, true);
				}}
			/>

			{notice && (
				<div key={notice.id} className="pointer-events-none fixed inset-x-0 bottom-[calc(5rem+env(safe-area-inset-bottom))] z-[70] flex justify-center px-4 md:bottom-6">
					<div className="pointer-events-auto flex max-w-sm items-center gap-2 rounded-xl bg-gray-900 px-4 py-3 text-sm text-white shadow-xl shadow-black/25 dark:bg-gray-700" role="status" aria-live="polite">
						<span className="text-emerald-400" aria-hidden="true">
							✓
						</span>
						{notice.text}
					</div>
				</div>
			)}
		</>
	);
}

interface Notice {
	id: number;
	text: string;
}

/** Confirmation at the bottom of the screen, gone by itself. */
function useNotice(): [Notice | null, (text: string) => void] {
	const [notice, setNotice] = useState<Notice | null>(null);
	useEffect(() => {
		if (!notice) return;
		const timer = setTimeout(() => setNotice(null), 3200);
		return () => clearTimeout(timer);
	}, [notice]);
	return [notice, (text) => setNotice({ id: Date.now(), text })];
}

function FirstRun({ onStart }: { onStart: () => void }) {
	const steps = [t`Standort anlegen, z.B. „Zuhause"`, t`Zähler hinzufügen (mit Preis für die Kostenschätzung)`, t`Regelmäßig ablesen – ab zwei Werten gibt's Statistik`];
	return (
		<section className={`${card} px-6 py-12 text-center`}>
			<div className="mx-auto flex h-16 w-16 items-center justify-center rounded-3xl bg-gradient-to-br from-amber-400 to-orange-500 text-3xl shadow-lg shadow-amber-500/25" aria-hidden="true">
				⚡
			</div>
			<h1 className="mt-4 text-2xl font-bold text-gray-900 dark:text-gray-100">{t`Verbrauchstracker`}</h1>
			<p className="mx-auto mt-2 max-w-md text-sm text-gray-500 dark:text-gray-400">
				{t`Strom, Wasser, Gas & Wärme im Blick: Zählerstände erfassen, Kosten hochrechnen, Ausreißer erkennen – und bei Solaranlagen die Einspeisung auswerten.`}
			</p>
			<ol className="mx-auto mt-6 grid max-w-md gap-2 text-left text-sm text-gray-600 dark:text-gray-300">
				{steps.map((step, i) => (
					<li key={step} className="flex gap-3">
						<span className="font-semibold text-amber-600">{i + 1}</span> {step}
					</li>
				))}
			</ol>
			<button type="button" className={`${btnPrimary} mt-6`} onClick={onStart}>
				{t`Standort anlegen`}
			</button>
		</section>
	);
}

interface LocationOverviewProps {
	location: ConsumptionLocation;
	/** Without the archived ones. Empty until the overview of this location has arrived. */
	meters: MeterOverview[];
	loading: boolean;
	version: number;
	/** Kinds of meters that occur here, one of them is evaluated below the cards. */
	types: MeterType[];
	activeType: MeterType | null;
	onType: (type: MeterType) => void;
	showArchived: boolean;
	onShowArchived: (show: boolean) => void;
	onPickLocation: () => void;
	onEditLocation: () => void;
	onAddLocation: () => void;
	onAddMeter: () => void;
	onExport: () => void;
	onOpenMeter: (id: string, tab?: MeterTab) => void;
	onRead: (meters: ConsumptionMeter[]) => void;
}

function LocationOverview({
	location,
	meters,
	loading,
	version,
	types,
	activeType,
	onType,
	showArchived,
	onShowArchived,
	onOpenMeter,
	onRead,
	onAddMeter,
	...actions
}: LocationOverviewProps) {
	const active = (location.meters ?? []).filter((m) => !m.archived);
	const archived = (location.meters ?? []).filter((m) => m.archived);
	const stale = meters.map((o) => o.meter).filter((m) => !m.latest_date || daysSince(m.latest_date) > STALE_READING_DAYS);
	const solar = meters.filter((o) => o.meter.feed_in_enabled);

	const meterHref = (id: string) => `?ort=${location.id}&zaehler=${id}`;
	function openOnClick(e: MouseEvent, id: string, tab?: MeterTab): void {
		if (!isPlainClick(e)) return;
		e.preventDefault();
		onOpenMeter(id, tab);
	}

	return (
		<div className="space-y-4">
			<Header location={location} meters={meters} onRead={onRead} onAddMeter={onAddMeter} {...actions} />

			{stale.length > 0 && <StaleHint meters={stale} onRead={() => onRead(stale)} />}

			<CostSummary meters={meters} />

			{solar.map((o) => (
				<SolarTeaser key={o.meter.id} overview={o} named={solar.length > 1} href={`${meterHref(o.meter.id)}&tab=solar`} onOpen={(e) => openOnClick(e, o.meter.id, 'solar')} />
			))}

			<section>
				<div className="mb-2 mt-2 flex items-center justify-between px-1">
					<h2 className="text-sm font-semibold text-gray-700 dark:text-gray-300">{t`Zähler`}</h2>
					<button type="button" className="rounded-lg px-2 py-1 text-xs font-semibold text-amber-700 hover:bg-amber-100/60 dark:text-amber-400 dark:hover:bg-amber-500/10" onClick={onAddMeter}>
						{t`+ Zähler hinzufügen`}
					</button>
				</div>
				{meters.length > 0 ? (
					<div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
						{meters.map((o) => (
							<MeterCard key={o.meter.id} overview={o} href={meterHref(o.meter.id)} onOpen={(e) => openOnClick(e, o.meter.id)} onRead={() => onRead([o.meter])} />
						))}
					</div>
				) : loading ? (
					<div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
						{active.map((m) => (
							<div key={m.id} className="h-36 animate-pulse rounded-3xl bg-white/70 dark:bg-gray-800/60" />
						))}
					</div>
				) : (
					<div className={`${card} px-6 py-10 text-center`}>
						<div className="text-4xl" aria-hidden="true">🔌</div>
						<p className="mt-2 font-semibold text-gray-900 dark:text-gray-100">{t`Noch keine Zähler in ${location.name}`}</p>
						<p className="mt-1 text-sm text-gray-500 dark:text-gray-400">{t`Lege deinen ersten Zähler an – z.B. den Stromzähler im Keller.`}</p>
						<button type="button" className={`${btnPrimary} mt-4`} onClick={onAddMeter}>
							{t`Zähler hinzufügen`}
						</button>
					</div>
				)}
			</section>

			{activeType && (
				<section className="pt-2">
					<div className="mb-3 flex flex-wrap items-center justify-between gap-2 px-1">
						<h2 className="text-sm font-semibold text-gray-700 dark:text-gray-300">{t`Auswertung ${location.name}`}</h2>
						{types.length > 1 && (
							<div className="flex gap-1.5 overflow-x-auto">
								{types.map((t) => (
									<button
										key={t}
										type="button"
										onClick={() => onType(t)}
										aria-pressed={activeType === t}
										className={`shrink-0 rounded-full px-3 py-1.5 text-xs font-semibold transition ${
											activeType === t
												? `${METER_TYPE_TINT[t]} ring-1 ring-current/20`
												: 'bg-white/70 text-gray-500 hover:text-gray-800 dark:bg-gray-800/60 dark:text-gray-400 dark:hover:text-gray-200'
										}`}
									>
										{METER_TYPE_ICONS[t]} {METER_TYPE_LABELS[t]}
									</button>
								))}
							</div>
						)}
					</div>
					<LocationTypeDetail key={`${location.id}:${activeType}`} location={location} meterType={activeType} version={version} />
				</section>
			)}

			{archived.length > 0 && <ArchivedMeters meters={archived} open={showArchived} onToggle={() => onShowArchived(!showArchived)} href={meterHref} onOpen={openOnClick} />}
		</div>
	);
}

type HeaderProps = Pick<LocationOverviewProps, 'location' | 'meters' | 'onPickLocation' | 'onEditLocation' | 'onAddLocation' | 'onAddMeter' | 'onExport' | 'onRead'>;

function Header({ location, meters, onPickLocation, onEditLocation, onAddLocation, onAddMeter, onExport, onRead }: HeaderProps) {
	const lastReading = meters
		.map((o) => o.meter.latest_date)
		.filter((d) => !!d)
		.sort()
		.at(-1);
	return (
		<header className={`${card} p-4 sm:p-6`}>
			<div className="flex items-start gap-2">
				<button type="button" className="group min-w-0 flex-1 rounded-xl text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-400" onClick={onPickLocation} aria-haspopup="dialog">
					<p className="text-xs font-semibold uppercase tracking-[0.2em] text-amber-600 dark:text-amber-400">{t`Verbrauch`}</p>
					<h1 className="mt-0.5 flex items-center gap-1.5 text-2xl font-bold text-gray-900 dark:text-gray-100 sm:text-3xl">
						<span aria-hidden="true">{location.icon ?? '🏠'}</span>
						<span className="truncate">{location.name}</span>
						<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" className="h-5 w-5 shrink-0 text-gray-400 transition group-hover:translate-y-0.5 group-hover:text-amber-500">
							<path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" />
						</svg>
					</h1>
				</button>
				<ActionMenu
					label={t`Standort-Menü`}
					className="relative shrink-0"
					buttonClass="flex h-10 w-10 items-center justify-center rounded-xl text-gray-500 transition hover:bg-gray-100 dark:text-gray-400 dark:hover:bg-gray-800"
					items={[
						{ text: t`➕ Zähler hinzufügen`, onSelect: onAddMeter },
						{ text: t`✏️ Standort bearbeiten`, onSelect: onEditLocation },
						{ text: t`🏠 Neuer Standort`, onSelect: onAddLocation },
						{ text: t`⬇️ Alle Ablesungen als CSV`, onSelect: onExport }
					]}
				/>
			</div>

			<p className="mt-2 text-sm text-gray-500 dark:text-gray-400">
				{plural(meters.length, { one: '# Zähler', other: '# Zähler' })}
				{lastReading && ` · ${t`zuletzt abgelesen ${relativeDay(lastReading)}`}`}
			</p>

			{meters.length > 0 && (
				<div className="mt-4 flex flex-wrap gap-2">
					<button type="button" className={`${btnPrimary} flex-1 py-3 sm:flex-none`} onClick={() => onRead(meters.map((o) => o.meter))}>
						<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="h-5 w-5">
							<path strokeLinecap="round" strokeLinejoin="round" d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2m-6 9l2 2 4-4" />
						</svg>
						{t`Zähler ablesen`}
					</button>
				</div>
			)}
		</header>
	);
}

function StaleHint({ meters, onRead }: { meters: ConsumptionMeter[]; onRead: () => void }) {
	const [first] = meters;
	return (
		<button
			type="button"
			onClick={onRead}
			className="flex w-full items-center gap-3 rounded-2xl border border-amber-200 bg-amber-50 p-3.5 text-left transition hover:bg-amber-100 dark:border-amber-500/20 dark:bg-amber-500/10 dark:hover:bg-amber-500/15"
		>
			<span className="text-xl" aria-hidden="true">⏰</span>
			<span className="min-w-0 flex-1 text-sm text-amber-900 dark:text-amber-200">
				{meters.length === 1 ? (
					<>
						{first.latest_date ? (
							<Trans>
								<strong>{first.name}</strong> wurde seit über 5 Wochen nicht abgelesen.
							</Trans>
						) : (
							<Trans>
								<strong>{first.name}</strong> wurde noch nie abgelesen.
							</Trans>
						)}
					</>
				) : (
					<>
						<Trans>
							<strong>{meters.length} Zähler</strong> wurden länger nicht abgelesen.
						</Trans>
					</>
				)}
				<span className="block text-xs text-amber-700 dark:text-amber-300/80">{t`Regelmäßige Werte machen Statistik und Prognosen genauer.`}</span>
			</span>
			<span className="shrink-0 text-sm font-semibold text-amber-700 dark:text-amber-300">{t`Ablesen ›`}</span>
		</button>
	);
}

function CostSummary({ meters }: { meters: MeterOverview[] }) {
	const costs = monthlyCosts(meters);
	const total = costs.reduce((sum, c) => sum + c.monthly, 0);
	if (costs.length === 0) return null;
	return (
		<section className={`${card} p-4 sm:p-5`}>
			<div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
				<div>
					<h2 className="text-xs font-medium text-gray-500 dark:text-gray-400">{t`Kosten-Hochrechnung`}</h2>
					<p className="mt-0.5 text-3xl font-bold tracking-tight text-gray-900 dark:text-gray-100">
						≈ {fmtEuro(total)} <span className="text-base font-medium text-gray-400">{t`/ Monat`}</span>
					</p>
					<p className="text-xs text-gray-500 dark:text-gray-400">{t`≈ ${fmtEuro(total * 12)} im Jahr · inkl. Grundgebühren, nach aktuellem Trend`}</p>
				</div>
				{costs.length > 1 && (
					<ul className="flex flex-wrap gap-2">
						{costs.map((c) => (
							<li key={c.type} className="flex items-center gap-1.5 rounded-full bg-gray-50 px-2.5 py-1 text-xs dark:bg-gray-800">
								<span className="h-2 w-2 rounded-full" style={{ background: METER_TYPE_COLORS[c.type] }} />
								<span className="text-gray-500 dark:text-gray-400">{METER_TYPE_LABELS[c.type]}</span>
								<span className="font-semibold text-gray-900 dark:text-gray-100">{fmtEuro(c.monthly)}</span>
							</li>
						))}
					</ul>
				)}
			</div>
			{costs.length > 1 && (
				<div className="mt-3 flex h-2 gap-0.5 overflow-hidden rounded-full" aria-hidden="true">
					{costs.map((c) => (
						<div key={c.type} style={{ width: `${(c.monthly / total) * 100}%`, background: METER_TYPE_COLORS[c.type] }} />
					))}
				</div>
			)}
		</section>
	);
}

interface SolarTeaserProps {
	overview: MeterOverview;
	/** There are several, so each says which meter it is. */
	named: boolean;
	href: string;
	onOpen: (e: MouseEvent) => void;
}

function SolarTeaser({ overview: { meter, solar }, named, href, onOpen }: SolarTeaserProps) {
	const facts = [solar?.year_to_date_revenue != null && t`≈ ${fmtEuro(solar.year_to_date_revenue)} Vergütung`, solar?.projected_year != null && t`Prognose Jahr ≈ ${fmtNum(solar.projected_year, 0)} kWh`];
	return (
		<PageLink
			href={href}
			onClick={onOpen}
			className="group block overflow-hidden rounded-3xl border border-amber-200/70 bg-gradient-to-br from-yellow-50 via-amber-50 to-orange-50 p-4 shadow-sm transition hover:-translate-y-0.5 hover:shadow-md dark:border-amber-500/20 dark:from-amber-500/10 dark:via-gray-900/60 dark:to-gray-900/60 sm:p-5"
		>
			<div className="flex items-start justify-between gap-3">
				<div className="min-w-0">
					<h2 className="flex items-center gap-1.5 text-sm font-semibold text-amber-900 dark:text-amber-200">
						<span aria-hidden="true">☀️</span> {t`Solar-Einspeisung`}
						{named ? ` · ${meter.name}` : ''}
					</h2>
					{solar?.year_to_date != null ? (
						<>
							<p className="mt-1 text-3xl font-bold tracking-tight text-gray-900 dark:text-gray-100">
								{fmtNum(solar.year_to_date, 0)} <span className="text-base font-medium text-gray-500">{t`kWh`}{' '}{new Date().getFullYear()}</span>
							</p>
							<p className="text-xs text-gray-600 dark:text-gray-400">{facts.filter(Boolean).join(' · ')}</p>
						</>
					) : (
						<p className="mt-1 text-sm text-gray-600 dark:text-gray-400">
							{meter.latest_feed_in != null ? t`Ab der zweiten Einspeise-Ablesung siehst du hier Statistik und Prognose.` : t`Trag beim nächsten Ablesen den Einspeise-Stand (2.8.0) mit ein.`}
						</p>
					)}
				</div>
				<span className="shrink-0 rounded-xl bg-white/70 px-3 py-1.5 text-xs font-semibold text-amber-800 transition group-hover:bg-white dark:bg-gray-900/60 dark:text-amber-300">{t`Auswertung ›`}</span>
			</div>
		</PageLink>
	);
}

interface ArchivedMetersProps {
	meters: ConsumptionMeter[];
	open: boolean;
	onToggle: () => void;
	href: (id: string) => string;
	onOpen: (e: MouseEvent, id: string) => void;
}

function ArchivedMeters({ meters, open, onToggle, href, onOpen }: ArchivedMetersProps) {
	return (
		<section className={card}>
			<button type="button" className="flex w-full items-center justify-between px-4 py-3 text-left sm:px-5" onClick={onToggle} aria-expanded={open}>
				<span className={cardTitle}>{t`Archivierte Zähler (${meters.length})`}</span>
				<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" className={`h-4 w-4 text-gray-400 transition ${open ? 'rotate-180' : ''}`}>
					<path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" />
				</svg>
			</button>
			{open && (
				<ul className="divide-y divide-gray-100 border-t border-gray-100 dark:divide-gray-800 dark:border-gray-800">
					{meters.map((m) => (
						<li key={m.id}>
							<PageLink href={href(m.id)} onClick={(e) => onOpen(e, m.id)} className="flex items-center gap-3 px-4 py-3 text-sm hover:bg-gray-50 dark:hover:bg-gray-800/50 sm:px-5">
								<span aria-hidden="true">{METER_TYPE_ICONS[m.meter_type]}</span>
								<span className="min-w-0 flex-1 truncate text-gray-700 dark:text-gray-300">{m.name}</span>
								<span className="text-xs text-gray-400">{m.latest_date ? t`zuletzt ${relativeDay(m.latest_date)}` : t`keine Ablesung`}</span>
							</PageLink>
						</li>
					))}
				</ul>
			)}
		</section>
	);
}

interface LocationPickerProps {
	locations: ConsumptionLocation[];
	selectedId: string | null;
	onSelect: (id: string) => void;
	onAdd: () => void;
}

function LocationPicker({ locations, selectedId, onSelect, onAdd }: LocationPickerProps) {
	return (
		<>
			<ul className="space-y-1.5 pt-1">
				{locations.map((loc) => (
					<li key={loc.id}>
						<button
							type="button"
							onClick={() => onSelect(loc.id)}
							className={`flex w-full items-center gap-3 rounded-2xl border p-3 text-left transition ${
								loc.id === selectedId ? 'border-amber-400 bg-amber-50 dark:border-amber-500/50 dark:bg-amber-500/10' : 'border-gray-200 hover:bg-gray-50 dark:border-gray-700 dark:hover:bg-gray-800'
							}`}
						>
							<span className="text-2xl" aria-hidden="true">
								{loc.icon ?? '🏠'}
							</span>
							<span className="min-w-0 flex-1">
								<span className="block truncate font-semibold text-gray-900 dark:text-gray-100">{loc.name}</span>
								<span className="block text-xs text-gray-500 dark:text-gray-400">{plural((loc.meters ?? []).filter((m) => !m.archived).length, { one: '# Zähler', other: '# Zähler' })}</span>
							</span>
							{loc.id === selectedId && (
								<span className="text-amber-600" aria-label={t`ausgewählt`}>
									✓
								</span>
							)}
						</button>
					</li>
				))}
			</ul>
			<button
				type="button"
				className="mt-3 w-full rounded-2xl border border-dashed border-gray-300 p-3 text-sm font-semibold text-gray-600 transition hover:border-amber-400 hover:text-amber-700 dark:border-gray-700 dark:text-gray-300"
				onClick={onAdd}
			>
				{t`+ Neuer Standort`}
			</button>
		</>
	);
}
