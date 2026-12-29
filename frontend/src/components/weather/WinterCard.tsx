import { t } from '@lingui/core/macro';
import { locale } from '$lib/i18n/language';
import { hourTime } from '$lib/i18n/format';
import { Fragment, useId, useState, type CSSProperties, type PointerEvent } from 'react';
import { getHourInTimezone } from '$lib/weather/utils';
import { formatHeight, formatSnowCm, type IceKind, type NewSnow, type SnowLine, type WinterOutlook } from '$lib/weather/winter';
import { LINE_CHART, snowLineChart, type LineChart } from '$lib/weather/winterChart';
import { Icon } from '../ui/Icon';
import { badgeTone } from './ui';
import css from './WinterCard.module.css';
import { WxCardHeader } from './WxCardHeader';

interface Props {
  /** From `buildWinterOutlook`; without snow and icy surfaces there is no card */
  outlook: WinterOutlook;
  timezone: string;
  elevation: number;
}

// Columns only once a day brings a noteworthy amount of snow; 1 cm should not look like much here
const MIN_SCALE_CM = 5;
const VISIBLE_CM = 0.5;

const ICE_TONE: Record<IceKind, string> = {
  glaze: 'bg-rose-100 text-rose-800 dark:bg-rose-400/15 dark:text-rose-200',
  snow: 'bg-amber-100 text-amber-900 dark:bg-amber-400/15 dark:text-amber-100',
  refreeze: 'bg-amber-100 text-amber-900 dark:bg-amber-400/15 dark:text-amber-100',
  rime: 'bg-amber-100 text-amber-900 dark:bg-amber-400/15 dark:text-amber-100',
};

const partTitleClass = 'text-sm font-semibold text-gray-900 dark:text-white';
const noteClass = 'text-xs leading-snug text-gray-600 dark:text-gray-300';

/** Do not split "9 Uhr" and "400 m" across two lines */
const glue = (text: string) => text.replace(/(\d) (Uhr|m)\b/g, '$1\u00a0$2');

export function WinterCard({ outlook, timezone, elevation }: Props) {
  const uid = useId();
  const { snow, line, ice } = outlook;
  const chart = line ? snowLineChart(line, timezone) : null;
  const showDays = snow.days.some((day) => day.cm >= 0.95);

  return (
    <section className={`wx-card ${css['wc-card']} @container p-4 sm:p-5`} aria-labelledby={`${uid}-title`}>
      <WxCardHeader
        icon="snowflake"
        tone={badgeTone.sky}
        title={t`Schnee und Glätte`}
        titleId={`${uid}-title`}
        subtitle={t`Dein Ort auf ${formatHeight(elevation, 10)} Höhe`}
      />

      <p className="mt-4 text-lg font-semibold leading-snug text-pretty text-gray-900 dark:text-white">{glue(outlook.headline)}</p>

      {ice && (
        <div className={`mt-3 flex items-start gap-2.5 rounded-xl px-3 py-2.5 ${ICE_TONE[ice.kind]}`}>
          <Icon name="warning" duotone className="mt-0.5 h-5 w-5 shrink-0" />
          <p className="min-w-0 text-sm leading-snug">
            <span className="font-semibold">
              {glue(t`${ice.label} möglich: ${ice.when}.`)}
            </span>{' '}
            {ice.detail}
          </p>
        </div>
      )}

      <dl className="mt-3 grid grid-cols-2 gap-2 @lg:grid-cols-3 [&>*:last-child:nth-child(odd)]:col-span-2 @lg:[&>*:last-child:nth-child(odd)]:col-span-1">
        <Tile label={t`Schneehöhe jetzt`} value={outlook.depthCm === null ? t`Kein Schnee` : `${outlook.depthCm} cm`} />
        <Tile label={t`Neuschnee in 24 Std.`} value={snow.next24 >= 0.05 ? formatSnowCm(snow.next24) : t`Keiner`} />
        {line && <Tile label={t`Schneefallgrenze jetzt`} value={line.estimated ? t`etwa ${formatHeight(line.now)}` : formatHeight(line.now)} />}
      </dl>

      {(showDays || chart) && (
        <div className="mt-5 grid gap-x-8 gap-y-5 @2xl:grid-cols-2">
          {showDays && <SnowDays snow={snow} />}
          {chart && line && <SnowLineView chart={chart} line={line} timezone={timezone} />}
        </div>
      )}

      <p className="mt-4 text-xs leading-snug text-gray-500 dark:text-gray-400">
        {line ? t`Schneehöhe und Schneefallgrenze aus dem Wettermodell, nicht gemessen.` : t`Schneehöhe aus dem Wettermodell, nicht gemessen.`}{' '}
        {line?.estimated && t`Die Grenze ist hier aus der Nullgradgrenze geschätzt.`}
      </p>
    </section>
  );
}

function Tile({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl bg-gray-100/80 px-3 py-2.5 dark:bg-white/5">
      <dt className="text-xs text-gray-600 dark:text-gray-300">{label}</dt>
      <dd className="mt-0.5 text-[0.9375rem] font-semibold tabular-nums text-gray-900 dark:text-white">{value}</dd>
    </div>
  );
}

function SnowDays({ snow }: { snow: NewSnow }) {
  const maxCm = Math.max(MIN_SCALE_CM, ...snow.days.map((day) => day.cm));
  const barShare = (cm: number) => Math.max(0.06, cm / maxCm).toFixed(3);
  return (
    <div className="flex min-w-0 flex-col">
      <h3 className={partTitleClass}>{t`Neuschnee je Tag in cm`}</h3>
      <ul className="mt-3 flex min-h-[7rem] max-w-[26rem] flex-1 gap-1">
        {snow.days.map((day) => (
          <li key={day.dateKey} className="flex min-w-0 flex-1 flex-col items-center text-xs tabular-nums">
            <span className="sr-only">
              {day.label}: {day.cm >= 0.05 ? formatSnowCm(day.cm) : t`kein Schnee`}
            </span>
            <span className="flex w-full flex-1 flex-col items-center justify-end gap-1" aria-hidden="true">
              {day.cm >= VISIBLE_CM && (
                <>
                  <span className="font-semibold text-gray-900 dark:text-white">{day.cm < 0.95 ? '<1' : Math.round(day.cm)}</span>
                  {/* The number sits above the column, hence never the full height */}
                  <span className={`${css['wc-bar']} w-5 rounded-t`} style={{ '--bar-h': barShare(day.cm) } as CSSProperties} />
                </>
              )}
            </span>
            <span className={`${css['wc-base']} h-px w-full`} aria-hidden="true" />
            <span
              className={`mt-1.5 ${day.cm >= VISIBLE_CM ? 'text-gray-900 dark:text-white' : 'text-gray-500 dark:text-gray-400'}`}
              aria-hidden="true"
            >
              {day.label}
            </span>
          </li>
        ))}
      </ul>
      {snow.melts && <p className={`mt-2 ${noteClass}`}>{t`Er fällt bei Temperaturen über null und bleibt kaum liegen.`}</p>}
    </div>
  );
}

function SnowLineView({ chart, line, timezone }: { chart: LineChart; line: SnowLine; timezone: string }) {
  // Tapping or hovering names time and height in the legend
  const [picked, setPicked] = useState<number | null>(null);
  const pick = picked === null ? null : valueAt(chart, line, picked, timezone);

  function pickAt(event: PointerEvent<SVGSVGElement>) {
    const box = event.currentTarget.getBoundingClientRect();
    if (box.width === 0) return;
    const x = ((event.clientX - box.left) / box.width) * LINE_CHART.width;
    const share = (x - LINE_CHART.left) / (LINE_CHART.right - LINE_CHART.left);
    setPicked(Math.round(Math.min(1, Math.max(0, share)) * (chart.points.length - 1)));
  }

  return (
    <div className="min-w-0">
      <h3 className={partTitleClass}>{glue(t`Schneefallgrenze ${line.trend}`)}</h3>
      <svg
        className="mt-2 block w-full max-w-[26rem] cursor-crosshair touch-pan-y select-none"
        viewBox={`0 0 ${LINE_CHART.width} ${LINE_CHART.height}`}
        role="img"
        aria-label={chart.summary}
        onPointerDown={pickAt}
        onPointerMove={pickAt}
        onPointerLeave={(event) => {
          if (event.pointerType === 'mouse') setPicked(null);
        }}
      >
        {chart.ticks.map((tick) => (
          <Fragment key={tick.label}>
            <path d={`M${LINE_CHART.left} ${tick.y} H${LINE_CHART.right}`} strokeWidth="1" className={css['wc-grid']} />
            <text x={LINE_CHART.left - 6} y={tick.y + 4} textAnchor="end" className={css['wc-label']}>
              {tick.label}
            </text>
          </Fragment>
        ))}
        <path d={chart.snowArea} className={css['wc-area']} />
        <path
          d={`M${LINE_CHART.left} ${chart.yPlace} H${LINE_CHART.right}`}
          strokeWidth="1.5"
          strokeDasharray="6 4"
          className={css['wc-place']}
        />
        <path
          d={chart.line}
          fill="none"
          strokeWidth="2"
          strokeLinejoin="round"
          strokeLinecap="round"
          className={css['wc-line']}
        />
        {chart.wet.map((span) => (
          <rect
            key={span.x}
            x={span.x}
            y={LINE_CHART.wetY}
            width={span.width}
            height={LINE_CHART.wetHeight}
            rx="2"
            className={css['wc-wet']}
          />
        ))}
        {chart.hours.map((hour, i) => (
          <text
            key={hour.x}
            x={hour.x}
            y={LINE_CHART.labelY}
            textAnchor={i === 0 ? 'start' : 'middle'}
            className={css['wc-label']}
          >
            {hour.label}
          </text>
        ))}
        {pick && (
          <>
            <path d={`M${pick.x} ${LINE_CHART.top} V${LINE_CHART.bottom}`} strokeWidth="1" className={css['wc-place']} />
            <circle cx={pick.x} cy={pick.y} r="5" strokeWidth="2" className={css['wc-dot']} />
          </>
        )}
      </svg>
      <p className={`mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 ${noteClass}`}>
        <span className="inline-flex items-center gap-1.5">
          <span className={css['wc-key-area']} aria-hidden="true" />
          {pick ? `${pick.label}: ${formatHeight(pick.height)}` : t`darüber fällt Schnee`}
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className={css['wc-key-place']} aria-hidden="true" />
          {t`dein Ort`}
        </span>
        {chart.wet.length > 0 && (
          <span className="inline-flex items-center gap-1.5">
            <span className={css['wc-key-wet']} aria-hidden="true" />
            {t`Niederschlag`}
          </span>
        )}
      </p>
    </div>
  );
}

/** Point of the line with time and height, null if it no longer exists */
function valueAt(chart: LineChart, line: SnowLine, index: number, timezone: string) {
  const point = chart.points[index];
  const value = line.points[index];
  if (!point || !value) return null;
  const weekday = value.time.toLocaleDateString(locale, { weekday: 'short', timeZone: timezone });
  return { ...point, label: `${weekday} ${hourTime(getHourInTimezone(value.time, timezone))}`, height: value.height };
}
