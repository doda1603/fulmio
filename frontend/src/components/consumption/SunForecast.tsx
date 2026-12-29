import { Trans } from '@lingui/react/macro';
import { t } from '@lingui/core/macro';
import { startTransition, useActionState, useEffect, useState } from 'react';
import { FavoritesService } from '$lib/favoritesService';
import { bestWindow, describePlanes, fetchSunForecast, USEFUL_IRRADIANCE, type PvOrientation, type SunDay, type SunHour, type SunWindow, SUN_QUALITY_LABELS } from '$lib/solarForecast';
import { fmtNum } from '$lib/consumptionFormat';
import { failureOf } from '$lib/react/errors';
import { useLoaded } from '$lib/react/useLoaded';

interface Props {
	peakKw: number | null;
	orientation: PvOrientation | null;
	tilt: number | null;
	/** Opens the meter settings, where size, orientation and tilt live. */
	onEdit: () => void;
}

interface Place {
	name: string;
	lat: number;
	lon: number;
}

const DAY_LABELS = [t`Heute`, t`Morgen`, t`Übermorgen`];

const QUALITY_CLASS: Record<SunDay['quality'], string> = {
	'sehr sonnig': 'bg-amber-100 text-amber-800 dark:bg-amber-500/15 dark:text-amber-200',
	sonnig: 'bg-amber-50 text-amber-700 dark:bg-amber-500/10 dark:text-amber-300',
	wechselhaft: 'bg-gray-100 text-gray-700 dark:bg-gray-800 dark:text-gray-300',
	trüb: 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'
};

/** Same rounding for the day and its measured part, so "16,5 gemessen" never sits under "≈ 16". */
function fmtKwh(kwh: number): string {
	return fmtNum(kwh, kwh < 10 ? 1 : 0);
}

function advice(day: SunDay, window: SunWindow | null, peakKw: number | null): string {
	if (!window) {
		const best = day.hours.reduce((a, b) => (b.irradiance > a.irradiance ? b : a), day.hours[0]);
		if (!best || best.irradiance < 40) return t`Kaum Sonne – flexible Geräte lieber auf einen sonnigeren Tag schieben.`;
		const span = t`${best.hour - 1}–${best.hour} Uhr`;
		return best.kw != null
			? t`Wenig Sonne, am meisten noch ${span} (≈ ${fmtNum(best.kw)} kW) – reicht eher für die Grundlast.`
			: t`Wenig Sonne, am meisten noch ${span} – reicht eher für die Grundlast.`;
	}
	const span = t`${window.from}–${window.to} Uhr`;
	if (peakKw != null) {
		const kw = (peakKw * window.avg * 0.8) / 1000;
		if (kw >= 3) return t`${span}: rund ${fmtNum(kw)} kW – genug für Waschmaschine, Trockner, Spülmaschine oder E-Auto gleichzeitig.`;
		if (kw >= 1.5) return t`${span}: rund ${fmtNum(kw)} kW – ideal für ein großes Gerät nach dem anderen.`;
		return t`${span}: rund ${fmtNum(kw)} kW – reicht für die Grundlast und ein kleineres Gerät.`;
	}
	if (window.avg >= 600) return t`${span}: starke Sonne – große Verbraucher hierhin legen.`;
	return t`${span}: brauchbare Sonne – gut für Waschmaschine oder Spülmaschine.`;
}

/** The favorite of the weather app. Null without one, or without an answer. */
async function favoritePlace(): Promise<Place | null> {
	const favorite = await FavoritesService.getDefaultFavorite().catch(() => null);
	return favorite && { name: favorite.nickname || favorite.location.name, lat: favorite.location.latitude, lon: favorite.location.longitude };
}

async function devicePlace(): Promise<Place> {
	if (!navigator.geolocation) throw new Error(t`Standortbestimmung wird nicht unterstützt`);
	const { coords } = await new Promise<GeolocationPosition>((resolve, reject) =>
		navigator.geolocation.getCurrentPosition(resolve, reject, { timeout: 10_000, maximumAge: 3_600_000 })
	);
	return { name: t`aktueller Standort`, lat: coords.latitude, lon: coords.longitude };
}

export function SunForecast(props: Props) {
	const favorite = useLoaded('favorite', favoritePlace);
	const [device, setDevice] = useState<Place | null>(null);
	const place = device ?? favorite.data;

	if (place) return <Forecast place={place} {...props} />;
	return favorite.pending ? <Skeleton /> : <AskForPlace onPlace={setDevice} />;
}

function Skeleton() {
	return (
		<div className="space-y-2 p-4 sm:p-5" aria-label={t`Lade Sonnenprognose`}>
			{[0, 1, 2].map((i) => (
				<div key={i} className="h-16 animate-pulse rounded-2xl bg-gray-100 dark:bg-gray-800" />
			))}
		</div>
	);
}

function AskForPlace({ onPlace }: { onPlace: (place: Place) => void }) {
	const [problem, locate, locating] = useActionState(() => failureOf(async () => onPlace(await devicePlace()), t`Standort konnte nicht ermittelt werden`), null);
	if (locating) return <Skeleton />;
	return (
		<div className="p-4 text-sm text-gray-600 dark:text-gray-300 sm:p-5">
			<p>{t`Für die Sonnenprognose brauche ich einen Ort. Lege in der Wetter-App einen Standard-Favoriten (⭐) fest – oder nutze deinen aktuellen Standort.`}</p>
			<button
				type="button"
				onClick={() => startTransition(locate)}
				className="mt-3 rounded-xl bg-amber-500 px-4 py-2 text-sm font-semibold text-white shadow-md shadow-amber-500/20 hover:bg-amber-600"
			>
				{t`Aktuellen Standort verwenden`}
			</button>
			{problem && (
				<p className="mt-3 text-red-600 dark:text-red-400" role="alert">
					{problem}
				</p>
			)}
		</div>
	);
}

function Forecast({ place, peakKw, orientation, tilt, onEdit }: Props & { place: Place }) {
	const nowHour = useCurrentHour();
	// Loads again when the meter's PV settings change in the meter sheet
	const { data, pending, error } = useLoaded(
		[place.lat, place.lon, peakKw, orientation, tilt].join('/'),
		() => fetchSunForecast(place.lat, place.lon, peakKw, orientation, tilt),
		t`Sonnenprognose nicht verfügbar`
	);
	if (pending) return <Skeleton />;
	if (error) return <p className="p-4 text-sm text-red-600 dark:text-red-400 sm:p-5">{error}</p>;
	const days = data ?? [];

	// With a known system size, "useful" means ~1.5 kW — enough for one big
	// appliance. A 10 kWp roof gets there at ~190 W/m², a small one needs more.
	const threshold = peakKw != null && peakKw > 0 ? Math.min(USEFUL_IRRADIANCE, Math.max(120, 1500 / (peakKw * 0.8))) : USEFUL_IRRADIANCE;
	// Shared scale across the days so they compare, but not so tall that autumn days flatten out.
	const peak = Math.max(350, ...days.flatMap((d) => d.hours.map((h) => h.irradiance)));

	return (
		<>
			<ul className="divide-y divide-gray-100 dark:divide-gray-800">
				{days.map((day, i) => (
					<DayRow key={day.date} day={day} name={DAY_LABELS[i] ?? day.date} pastUntil={i === 0 ? nowHour : -1} threshold={threshold} peak={peak} peakKw={peakKw} />
				))}
			</ul>
			<p className="px-4 pb-3 text-[11px] text-gray-400 dark:text-gray-500 sm:px-5">
				{[
					t`Prognose für ${place.name}`,
					days[0]?.measuredUntil != null ? t`Mittel aus 6 Wettermodellen (Open-Meteo), heute bisher per Satellit gemessen (blau)` : t`Mittel aus 6 Wettermodellen (Open-Meteo)`,
					describePlanes(orientation, tilt),
					peakKw == null && t`ohne Anlagengröße keine kW-Werte`
				]
					.filter(Boolean)
					.join(' · ')}
				.{' '}
				{(orientation == null || peakKw == null) && (
					<button type="button" onClick={onEdit} className="font-semibold text-amber-700 hover:underline dark:text-amber-400">
						{t`Anlage einstellen`}
					</button>
				)}
			</p>
		</>
	);
}

/** The clock hour, moves on while the page stays open. */
function useCurrentHour(): number {
	const [hour, setHour] = useState(() => new Date().getHours());
	useEffect(() => {
		const timer = setInterval(() => setHour(new Date().getHours()), 300_000);
		return () => clearInterval(timer);
	}, []);
	return hour;
}

interface DayRowProps {
	day: SunDay;
	name: string;
	/** Hours up to this one are over. */
	pastUntil: number;
	threshold: number;
	peak: number;
	peakKw: number | null;
}

function DayRow({ day, name, pastUntil, threshold, peak, peakKw }: DayRowProps) {
	const window = bestWindow(day.hours, threshold);
	const yieldKwh = day.kwh != null && fmtKwh(day.kwh);

	function barColor(h: SunHour): string {
		if (h.measured) return 'bg-sky-400 dark:bg-sky-500';
		if (window && h.hour > window.from && h.hour <= window.to) return 'bg-amber-500 dark:bg-amber-500';
		return h.irradiance >= threshold ? 'bg-amber-300 dark:bg-amber-700' : 'bg-gray-200 dark:bg-gray-700';
	}

	return (
		<li className="px-4 py-3.5 sm:px-5">
			<div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
				<p className="text-sm font-semibold text-gray-900 dark:text-gray-100">
					{name} <span className={`ml-1.5 rounded-full px-2 py-0.5 text-[11px] font-medium ${QUALITY_CLASS[day.quality]}`}>{SUN_QUALITY_LABELS[day.quality]}</span>
				</p>
				<p className="text-xs text-gray-500 dark:text-gray-400">
					{day.kwh != null ? (
						<>
							<Trans>
								≈ <strong className="font-semibold text-gray-800 dark:text-gray-200">{yieldKwh} kWh</strong> Erzeugung
							</Trans>
						</>
					) : (
						t`${fmtNum(day.irradiation)} kWh/m² Sonne`
					)}
				</p>
			</div>
			{day.measuredUntil != null && day.measuredIrradiation > 0 && (
				<p className="mt-0.5 text-xs text-sky-700 dark:text-sky-300">
					{day.measuredKwh != null
						? t`Bis ${day.measuredUntil} Uhr gemessen: ≈ ${fmtKwh(day.measuredKwh)} kWh erzeugt`
						: t`Bis ${day.measuredUntil} Uhr gemessen: ${fmtNum(day.measuredIrradiation)} kWh/m² Sonne`}
				</p>
			)}

			{/* Hourly sun strength 5–21 Uhr; the best window is highlighted */}
			<div className="mt-2 flex h-12 items-end gap-[2px]" role="img" aria-label={window ? t`Sonnenstärke im Tagesverlauf, bestes Fenster ${window.from} bis ${window.to} Uhr` : t`Sonnenstärke im Tagesverlauf, kein gutes Fenster`}>
				{day.hours
					.filter((h) => h.hour >= 6 && h.hour <= 21)
					.map((h) => (
						<div
							key={h.hour}
							className="flex h-full flex-1 flex-col justify-end"
							title={[`${t`${h.hour - 1}–${h.hour} Uhr`}: ${fmtNum(h.irradiance, 0)} W/m²`, h.kw != null && `≈ ${fmtNum(h.kw)} kW`, h.measured && t`gemessen`].filter(Boolean).join(' · ')}
						>
							<div
								className={`w-full rounded-t-[3px] ${barColor(h)} ${h.hour <= pastUntil && !h.measured ? 'opacity-35' : ''}`}
								style={{ height: `${Math.max(2, (h.irradiance / peak) * 100)}%` }}
							/>
						</div>
					))}
			</div>
			{/* Bars cover 5–21 Uhr (each value is the mean of the hour before it) */}
			<div className="relative mt-1 h-3 text-[10px] text-gray-400 dark:text-gray-500" aria-hidden="true">
				{[6, 9, 12, 15, 18].map((hour) => (
					<span key={hour} className="absolute -translate-x-1/2" style={{ left: `${((hour - 5) / 16) * 100}%` }}>
						{hour === 6 ? t`${hour} Uhr` : hour}
					</span>
				))}
			</div>
			<p className="mt-1.5 text-xs text-gray-600 dark:text-gray-300">{advice(day, window, peakKw)}</p>
		</li>
	);
}
