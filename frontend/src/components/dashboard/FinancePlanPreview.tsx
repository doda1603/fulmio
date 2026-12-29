import { t } from '@lingui/core/macro';
import { useState, type ReactNode } from 'react';
import { authService } from '$lib/authService';
import type { FinancePlanPreview as ServerPlan } from '$lib/dashboardService';
import { geaendertText, geraeteStand, partnerText, planKennzahlen, type PlanKennzahlen } from '$lib/financePlan/dashboard';
import { eur, monthLong, monthShort, nowIdx } from '$lib/financePlan/format';
import { readDevicePlan } from '$lib/financePlanDevice';
import '../financePlan/fonts.css';
import { Icon } from '../ui/Icon';
import type { CardProps } from './cards';
import { areaPath, scalePoints, smoothPath, type Point } from './chart';
import { CountUp } from './CountUp';
import { EmptyHint } from './EmptyHint';
import css from './FinancePlanPreview.module.css';
import { ACCENTS, caption, pill, placeholder } from './ui';
import { WidgetCard } from './WidgetCard';

const accent = ACCENTS.brass;
const good = 'bg-emerald-100 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-200';
const bad = 'bg-rose-100 text-rose-800 dark:bg-rose-500/15 dark:text-rose-200';

/** The state this device stored when it was last opened, along with its figures. */
function readDevice() {
	const plan = readDevicePlan(authService.getUser()?.id);
	const zahlen = plan && planKennzahlen(plan.data, nowIdx());
	return plan && zahlen ? { plan, zahlen } : null;
}

/**
 * The server only knows the encrypted plan. The figures come from the state on this
 * device; without it the card only shows that there is a plan.
 */
export function FinancePlanPreview({ data }: CardProps) {
	const [device] = useState(readDevice);
	const server = data?.finance_plan;

	// undefined while the dashboard is loading or could not load; null: there is no plan
	const known = server ? { id: server.id, version: server.version } : data ? null : undefined;
	const stand = device && geraeteStand(device.plan, known);
	const zahlen = device && stand !== 'fremd' ? device.zahlen : null;
	const partner = partnerText(server?.partners ?? []);
	const geaendert = geaendertText(server?.data_updated_at, new Date());

	return (
		<WidgetCard
			href="/finanzplan"
			title={t`Finanzplan`}
			module="finance_plan"
			accent="brass"
			badge={partner ? <Partner names={partner} /> : server && !zahlen && <Locked />}
		>
			{zahlen ? (
				<Figures zahlen={zahlen}>
					{stand === 'veraltet' ? (
						<span className={`font-semibold ${accent.text}`}>{server?.updated_by ? t`${server.updated_by} hat seitdem gespeichert · öffnen zum Aktualisieren` : t`Seitdem neu gespeichert · öffnen zum Aktualisieren`}</span>
					) : stand === 'ungesichert' ? (
						<span className={`font-semibold ${accent.text}`}>{t`Änderungen dieses Geräts noch nicht gespeichert`}</span>
					) : (
						[zahlen.etappenAlle ? t`${zahlen.etappenOk} von ${zahlen.etappenAlle} Zieletappen auf Kurs` : t`Noch keine Zieletappen`, geaendert && t`Stand ${geaendert}`].filter(Boolean).join(' · ')
					)}
				</Figures>
			) : !data ? (
				<>
					<div className={`${placeholder} h-8 w-36`} />
					<div className={`${placeholder} mt-3 h-10 w-full`} />
				</>
			) : server?.has_data ? (
				<Encrypted server={server} geaendert={geaendert} />
			) : (
				<EmptyHint
					text={server ? t`Der Plan ist angelegt, aber noch leer.` : t`Wohin entwickelt sich dein Geld? Rechne es Monat für Monat durch.`}
					action={server ? t`Jetzt einrichten` : t`Plan anlegen`}
					accent="brass"
				/>
			)}
		</WidgetCard>
	);
}

function Partner({ names }: { names: string }) {
	return (
		<span className={`${pill} ${accent.tint} max-w-[9rem] truncate`}>
			<Icon name="users" className="h-3.5 w-3.5" />
			<span className="truncate">{names}</span>
		</span>
	);
}

function Locked() {
	return (
		<span className={`${pill} ${accent.tint}`} title={t`Ende-zu-Ende verschlüsselt`}>
			<Icon name="lock-key" className="h-3.5 w-3.5" />
			<span className="sr-only">{t`Ende-zu-Ende verschlüsselt`}</span>
		</span>
	);
}

function Encrypted({ server, geaendert }: { server: ServerPlan; geaendert: string | null }) {
	return (
		<>
			<div className="flex items-center gap-3">
				<span className={css.lock} aria-hidden="true">
					<Icon name="lock-key" className="h-5 w-5" duotone />
				</span>
				<div className="min-w-0">
					<p className="m-0 text-sm font-semibold text-gray-900 dark:text-white">{t`Verschlüsselt`}</p>
					<p className={`${caption} m-0 truncate`}>
						{!geaendert ? t`Noch nie gespeichert` : server.updated_by ? t`Zuletzt geändert ${geaendert} von ${server.updated_by}` : t`Zuletzt geändert ${geaendert}`}
					</p>
				</div>
			</div>
			<EmptyHint text={t`Einmal hier entsperren, dann stehen die Zahlen auch auf dem Dashboard.`} action={t`Entsperren`} accent="brass" />
		</>
	);
}

/** `children` says how current the figures are. */
function Figures({ zahlen, children }: { zahlen: PlanKennzahlen; children: ReactNode }) {
	const { vorStart, kapital, ueberschuss, gesamt, naechste, minusAb } = zahlen;
	return (
		<>
			<p className={`${caption} m-0 flex flex-wrap items-baseline justify-between gap-x-2`}>
				<span>{vorStart ? t`Startkapital, Plan beginnt im ${monthLong(zahlen.startMi)}` : t`Kapital Ende ${monthLong(zahlen.jetztMi)}`}</span>
				{zahlen.szenarien > 1 && <span className="truncate font-semibold">{t`Szenario „${zahlen.szenario}“`}</span>}
			</p>
			<p className="m-0 mt-1 flex flex-wrap items-baseline gap-x-2.5 gap-y-1">
				<span className={`${css.figure} ${kapital < 0 ? 'text-rose-600 dark:text-rose-400' : 'text-gray-900 dark:text-white'}`}>
					<CountUp value={kapital} format={eur} />
				</span>
				{!vorStart && Math.round(ueberschuss) !== 0 && (
					<span className={`${pill} ${ueberschuss > 0 ? accent.tint : bad}`} title={t`Schnitt der nächsten zwölf Monate`}>
						{t`${eur(ueberschuss, { sign: true })} im Monat`}
					</span>
				)}
			</p>
			{gesamt !== null && (
				<p className={`${caption} m-0 mt-1`} title={t`Kapital plus Vermögenswerte wie eine Immobilie, minus Schulden`}>
					{t`Gesamtvermögen`} <span className="font-semibold text-gray-800 dark:text-gray-200">{eur(gesamt)}</span>
				</p>
			)}

			{naechste ? (
				<p className="m-0 mt-2.5 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-sm text-gray-800 dark:text-gray-200">
					<Icon name={naechste.ruhestand ? 'sun-horizon' : 'flag'} className={`h-4 w-4 ${accent.text}`} />
					<span className="min-w-0 truncate">
						<span className="font-semibold">{naechste.name}</span>
						{!naechste.ruhestand && <span className="text-gray-600 dark:text-gray-400"> {t`bis ${monthShort(naechste.mi)}`}</span>}
					</span>
					{naechste.ok ? <span className={`${pill} ${good}`}>{t`auf Kurs`}</span> : <span className={`${pill} ${bad}`}>{t`es fehlen ${eur(naechste.betrag)}`}</span>}
				</p>
			) : (
				minusAb !== null && (
					<p className="m-0 mt-2.5 flex items-center gap-2 text-sm font-semibold text-rose-700 dark:text-rose-300">
						<Icon name="warning" className="h-4 w-4" />
						{t`im Minus ab ${monthLong(minusAb)}`}
					</p>
				)
			)}

			<div className={`${caption} m-0 mt-auto flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 pt-2`}>
				<p className="m-0 min-w-0">{children}</p>
				<p className="m-0 shrink-0 tabular-nums">
					{t`Ende ${monthShort(zahlen.endeMi)}`}: <b className="font-semibold text-gray-900 dark:text-white">{eur(zahlen.ende)}</b>
				</p>
			</div>

			<Spark zahlen={zahlen} />
		</>
	);
}

const W = 320;
const H = 56;
const PAD = 6;

/** "Today" between two points of the thinned-out curve, in percent of the area */
function todayOn(points: Point[], share: number) {
	const pos = share * (points.length - 1);
	const i = Math.min(Math.floor(pos), points.length - 2);
	const y = points[i].y + (points[i + 1].y - points[i].y) * (pos - i);
	// Not halfway over the edge of the card
	return { left: `${Math.min(97, Math.max(3, share * 100))}%`, top: `${(y / H) * 100}%` };
}

/** Zero line only if the curve crosses it */
function zeroLine(verlauf: number[]): number | null {
	const min = Math.min(...verlauf);
	const max = Math.max(...verlauf);
	return min < 0 && max > 0 ? PAD + (1 - (0 - min) / (max - min)) * (H - 2 * PAD) : null;
}

/** The course of the capital at the bottom edge of the card. */
function Spark({ zahlen: { verlauf, vorStart, jetztAnteil } }: { zahlen: PlanKennzahlen }) {
	const points = scalePoints(verlauf, W, H, PAD);
	const line = smoothPath(points);
	const area = areaPath(line, points, H);
	const zeroY = zeroLine(verlauf);

	return (
		<div className="relative -mx-4 -mb-4 mt-2 sm:-mx-5 sm:-mb-5" style={{ color: `rgb(${accent.glow})` }}>
			<svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className={`${css.spark} block h-14 w-full overflow-visible`} aria-hidden="true">
				<defs>
					<linearGradient id="fp-dash-fill" x1="0" y1="0" x2="0" y2="1">
						<stop offset="0%" stopColor="currentColor" stopOpacity="0.34" />
						<stop offset="100%" stopColor="currentColor" stopOpacity="0" />
					</linearGradient>
				</defs>
				{zeroY !== null && <line x1="0" x2={W} y1={zeroY} y2={zeroY} className="stroke-rose-500/60" strokeDasharray="3 4" vectorEffect="non-scaling-stroke" />}
				{area && <path d={area} fill="url(#fp-dash-fill)" />}
				<path d={line} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
			</svg>
			{!vorStart && points.length >= 2 && <span className={css.today} style={todayOn(points, jetztAnteil)} aria-hidden="true" />}
		</div>
	);
}
