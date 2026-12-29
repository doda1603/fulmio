import { t } from '@lingui/core/macro';
import { locale } from '$lib/i18n/language';
import { Fragment, useEffect, useState, type PointerEvent } from 'react';
import { useStore } from '$lib/react/useStore';
import { minuteClock } from '$lib/weather/clock';
import {
  hasForecastSkill,
  SKILL_CHART,
  skillChart,
  skillHeadline,
  skillLeads,
  skillMetrics,
  skillSubtitle,
  type SkillChart,
} from '$lib/weather/forecastSkill';
import {
  correctionNote,
  modelScoreRows,
  watchCalibration,
  type CalibrationPayload,
  type CalibrationSkill,
} from '$lib/weather/stationData';
import { formatDecimal, getDateKeyInTimezone } from '$lib/weather/utils';
import css from './ForecastSkillCard.module.css';
import { badgeTone } from './ui';
import { WxCardHeader } from './WxCardHeader';

interface Props {
  lat: number;
  lon: number;
  timezone: string;
}

/** A station's first evaluation takes a while; the card may keep asking longer than the consensus */
const RETRIES = 4;

const DOT = 4;

/** Connection from the edge of the ring to the dot; the ring stays empty inside */
const connector = (yForecast: number, yMeasured: number) => {
  const gap = yMeasured - yForecast;
  return Math.abs(gap) <= DOT ? null : { y1: yForecast + Math.sign(gap) * DOT, y2: yMeasured };
};

/** With a decimal: rounded, 7.6° against 6.9° would look like a whole degree apart */
const degrees = (value: number) => `${formatDecimal(value)}°`;

export function ForecastSkillCard({ lat, lon, timezone }: Props) {
  const now = useStore(minuteClock);
  const placeKey = `${lat},${lon}`;
  // The answer carries its place, so the card of the last one is gone at once
  const [answer, setAnswer] = useState<{ key: string; calibration: CalibrationPayload | null } | null>(null);

  useEffect(
    () => watchCalibration(lat, lon, (calibration) => setAnswer({ key: placeKey, calibration }), RETRIES),
    [placeKey, lat, lon],
  );

  const calibration = answer?.key === placeKey ? answer.calibration : null;
  if (!hasForecastSkill(calibration)) return null;

  const { skill } = calibration;
  const chart = skillChart(skill.recent, getDateKeyInTimezone(now, timezone));
  const metrics = skillMetrics(skill);
  const leads = skillLeads(skill);
  const models = modelScoreRows(calibration);
  const correction = correctionNote(calibration);

  return (
    <section className={`wx-card ${css['fs-card']} @container p-4 sm:p-5`} aria-labelledby="forecast-skill-title">
      <WxCardHeader
        icon="target"
        tone={badgeTone.emerald}
        title={t`Wie gut war die Vorhersage?`}
        titleId="forecast-skill-title"
        subtitle={skillSubtitle(calibration.days, calibration.station)}
      />

      <div className="mt-4 grid gap-x-8 gap-y-4 @2xl:grid-cols-[minmax(0,26rem)_minmax(0,1fr)]">
        <div className="min-w-0">
          <p className="text-lg font-semibold leading-snug text-gray-900 dark:text-white">{skillHeadline(skill)}</p>
          {chart && <RecentDays key={placeKey} chart={chart} recent={skill.recent} />}
        </div>

        <div className="min-w-0">
          {metrics.length > 0 && (
            <dl className="grid grid-cols-2 gap-2">
              {metrics.map((metric) => (
                <div key={metric.label} className="rounded-xl bg-gray-100/80 px-3 py-2.5 dark:bg-white/5">
                  <dt className="text-xs text-gray-600 dark:text-gray-300">{metric.label}</dt>
                  <dd className="mt-0.5 text-[0.9375rem] font-semibold tabular-nums text-gray-900 dark:text-white">
                    {metric.value}
                  </dd>
                </div>
              ))}
            </dl>
          )}

          {leads && (
            <>
              <h3 className="mt-4 text-xs text-gray-600 dark:text-gray-300">{leads.title}</h3>
              <dl className="mt-1.5 space-y-1.5">
                {leads.rows.map((row) => (
                  <div key={row.lead} className="grid grid-cols-[5.5rem_minmax(0,1fr)_2.75rem] items-center gap-2 text-xs">
                    <dt className="text-gray-600 dark:text-gray-300">{row.label}</dt>
                    <div className="h-2 overflow-hidden rounded-full bg-gray-200 dark:bg-white/10" aria-hidden="true">
                      <div
                        className="h-full rounded-full bg-emerald-500 dark:bg-emerald-400"
                        style={{ width: `${(row.fraction * 100).toFixed(1)}%` }}
                      />
                    </div>
                    <dd className="text-right font-medium tabular-nums text-gray-800 dark:text-gray-100">{row.value}</dd>
                  </div>
                ))}
              </dl>
            </>
          )}

          {models.length > 0 && (
            <>
              <h3 className="mt-4 text-xs text-gray-600 dark:text-gray-300">{t`Die Modelle einzeln, Fehler für den Folgetag`}</h3>
              <table className="mt-1 w-full text-left text-xs tabular-nums text-gray-700 dark:text-gray-200">
                <thead className="text-gray-500 dark:text-gray-400">
                  <tr>
                    <th className="py-0.5 font-medium">{t`Modell`}</th>
                    <th className="py-0.5 font-medium">{t`Temperatur`}</th>
                    <th className="py-0.5 font-medium">{t`Regen pro Tag`}</th>
                  </tr>
                </thead>
                <tbody>
                  {models.map((row) => (
                    <tr key={row.label}>
                      <td className="py-0.5">{row.label}</td>
                      <td className={row.bestTemp ? 'py-0.5 font-semibold' : 'py-0.5'}>{row.temp}</td>
                      <td className={row.bestRain ? 'py-0.5 font-semibold' : 'py-0.5'}>{row.rain}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </>
          )}
          {correction && <p className="mt-3 text-xs leading-relaxed text-gray-600 dark:text-gray-300">{correction}</p>}
        </div>
      </div>

      <p className="mt-4 text-xs leading-relaxed text-gray-500 dark:text-gray-400">
        {t`Verglichen wird die Mischung aus drei Wettermodellen mit den Messungen der Station. Was die App zusätzlich einrechnet (weitere Modelle, bekannte Abweichungen vor Ort, eigene Gewichte), steckt hier nicht drin.`}
      </p>
    </section>
  );
}

/** The latest highs: forecast against measured */
function RecentDays({ chart, recent }: { chart: SkillChart; recent: CalibrationSkill['recent'] }) {
  // Tapping or hovering shows a day's values in the legend
  const [picked, setPicked] = useState<number | null>(null);
  const pickedDay = picked !== null ? (chart.days[picked] ?? null) : null;
  const pickedValues = pickedDay ? (recent.find((d) => d.date === pickedDay.date) ?? null) : null;

  function pick(event: PointerEvent<SVGSVGElement>) {
    const box = event.currentTarget.getBoundingClientRect();
    if (box.width === 0) return;
    const x = ((event.clientX - box.left) / box.width) * SKILL_CHART.width;
    let nearest = 0;
    chart.days.forEach((day, i) => {
      if (Math.abs(day.x - x) < Math.abs(chart.days[nearest].x - x)) nearest = i;
    });
    setPicked(nearest);
  }

  return (
    <>
      <svg
        className="mt-3 block w-full max-w-[26rem] cursor-crosshair select-none"
        viewBox={`0 0 ${SKILL_CHART.width} ${SKILL_CHART.height}`}
        role="img"
        aria-label={chart.summary}
        onPointerDown={pick}
        onPointerMove={pick}
        onPointerLeave={(event) => {
          if (event.pointerType === 'mouse') setPicked(null);
        }}
      >
        {chart.ticks.map((tick) => (
          <Fragment key={tick.label}>
            <path
              d={`M${SKILL_CHART.left - 6} ${tick.y} H${SKILL_CHART.right + 6}`}
              strokeWidth="1"
              strokeDasharray="2 4"
              className={css['fs-grid']}
            />
            <text x={SKILL_CHART.left - 10} y={tick.y + 4} textAnchor="end" className={css['fs-label']}>
              {tick.label}
            </text>
          </Fragment>
        ))}
        <path d={`M8 ${SKILL_CHART.baseline} H312`} strokeWidth="1" className={css['fs-grid']} />

        {pickedDay && (
          <rect
            x={pickedDay.x - 9}
            y={SKILL_CHART.top - 10}
            width="18"
            height={SKILL_CHART.baseline - SKILL_CHART.top + 10}
            rx="9"
            className={css['fs-pick']}
          />
        )}

        {chart.days.map((day) => {
          const link = connector(day.yForecast, day.yMeasured);
          return (
            <Fragment key={day.date}>
              {link && <path d={`M${day.x} ${link.y1} V${link.y2}`} strokeWidth="1.5" className={css['fs-link']} />}
              <circle cx={day.x} cy={day.yForecast} r={DOT} fill="none" strokeWidth="1.5" className={css['fs-ring']} />
              <circle cx={day.x} cy={day.yMeasured} r={DOT} className={css['fs-dot']} />
            </Fragment>
          );
        })}

        <text x="8" y={SKILL_CHART.labelY} className={css['fs-label']}>
          {chart.firstLabel}
        </text>
        <text x="312" y={SKILL_CHART.labelY} textAnchor="end" className={css['fs-label']}>
          {chart.lastLabel}
        </text>
      </svg>

      {/* Legend; with a day selected, its values are shown with it */}
      <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-gray-600 dark:text-gray-300">
        <span className="inline-flex items-center gap-1.5">
          <span className={css['fs-key-ring']} aria-hidden="true" />
          {pickedValues ? t`vorhergesagt ${degrees(pickedValues.forecast)}` : t`vorhergesagt`}
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className={css['fs-key-dot']} aria-hidden="true" />
          {pickedValues ? t`gemessen ${degrees(pickedValues.measured)}` : t`gemessen (Höchstwert)`}
        </span>
        {pickedDay && (
          <span className="text-gray-500 dark:text-gray-400">
            {new Date(`${pickedDay.date}T12:00:00Z`).toLocaleDateString(locale, {
              weekday: 'short',
              day: 'numeric',
              month: 'numeric',
              timeZone: 'UTC',
            })}
          </span>
        )}
      </p>
    </>
  );
}
