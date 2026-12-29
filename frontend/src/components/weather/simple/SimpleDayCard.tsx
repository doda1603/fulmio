import { t } from '@lingui/core/macro';
import { useId, useState } from 'react';
import { StillWhenClosed } from '$lib/react/StillWhenClosed';
import { slide, usePresence } from '$lib/react/transitions';
import { useStore } from '$lib/react/useStore';
import { getMoonPhase } from '$lib/weather/astronomy';
import { minuteClock } from '$lib/weather/clock';
import { buildSunArc, formatDuration, lightHours, type SunArc } from '$lib/weather/dayOverview';
import type { WeatherData } from '$lib/weather/types';
import { formatTime } from '$lib/weather/utils';
import { Icon } from '../../ui/Icon';
import { MoonPhaseIcon } from '../MoonPhaseIcon';
import css from './SimpleDayCard.module.css';

interface Props {
  weatherData: WeatherData;
}

// Wide arc above the horizon; rain runs as dots on an arc below it
const W = 320;
const H = 132;
const CX = 160;
const CY = 112;
const ARC = { rx: 132, ry: 84 };
const RAIN = { rx: 121, ry: 73 };

function point(fraction: number, r: { rx: number; ry: number }): [number, number] {
  const a = Math.PI * fraction;
  return [CX - r.rx * Math.cos(a), CY - r.ry * Math.sin(a)];
}

function arcPath(from: number, to: number, r: { rx: number; ry: number }): string {
  const [x1, y1] = point(from, r);
  const [x2, y2] = point(to, r);
  return `M${x1.toFixed(1)} ${y1.toFixed(1)} A${r.rx} ${r.ry} 0 0 1 ${x2.toFixed(1)} ${y2.toFixed(1)}`;
}

const STARS = [
  [38, 22, 1.1], [71, 44, 0.8], [104, 16, 1.3], [139, 38, 0.8], [168, 14, 1],
  [203, 34, 1.3], [236, 18, 0.8], [262, 46, 1.1], [291, 24, 0.9],
];

const RAYS = [0, 45, 90, 135, 180, 225, 270, 315];

const slideLight = slide(240);

function centerValue(arc: SunArc, tz: string): string {
  if (arc.phase === 'day') return formatDuration(arc.remainingMinutes ?? 0);
  if (arc.phase === 'before') return t`in ${formatDuration(arc.untilSunriseMinutes ?? 0)}`;
  return t`Morgen ${formatTime(arc.sunrise, tz)}`;
}

/** Only sun and daylight: the course of the weather is shown by header and hour strip */
export function SimpleDayCard({ weatherData }: Props) {
  const uid = useId();
  const now = useStore(minuteClock);
  // Expandable: the day's special light and the moon
  const [showMore, setShowMore] = useState(false);

  const tz = weatherData.location.timezone;
  const arc = buildSunArc(weatherData, now);
  const moon = getMoonPhase(now);

  if (!arc) return null;
  const daylight = formatDuration(arc.daylightMinutes);
  return (
    <section aria-labelledby={`${uid}-title`}>
      <h2 id={`${uid}-title`} className="wx-h">
        {t`Dein Tag`}
      </h2>
      <div className={`${css.sd} mt-3`}>
        <SunPicture arc={arc} />

        <div className={css['sd-foot']}>
          <dl className={css['sd-edge']}>
            <dt>{t`Aufgang`}</dt>
            <dd>{formatTime(arc.sunrise, tz)}</dd>
          </dl>
          <p className="min-w-0 text-center">
            <strong className="block text-xl font-bold leading-tight tracking-tight tabular-nums">{centerValue(arc, tz)}</strong>{' '}
            <span className="block text-sm text-gray-200">
              {arc.phase === 'day' ? t`Tageslicht übrig` : t`geht die Sonne auf`}
            </span>
          </p>
          <dl className={`${css['sd-edge']} text-right`}>
            <dt>{t`Untergang`}</dt>
            <dd>{formatTime(arc.sunset, tz)}</dd>
          </dl>
        </div>
        <p className="px-5 text-center text-xs text-gray-300">
          {arc.phase === 'tomorrow' ? t`Morgen ${daylight} Tageslicht` : t`Heute ${daylight} Tageslicht`}
          {arc.rainSegments.length > 0 && `, ${t`gepunktet unter dem Bogen: Regen`}`}
        </p>
        <button type="button" className={css['sd-more']} aria-expanded={showMore} onClick={() => setShowMore(!showMore)}>
          <MoonPhaseIcon illumination={moon.illumination} waxing={moon.isWaxing} className="h-6 w-6" />
          {t`Mond und schönes Licht`}
          <Icon name="caret-down" className={`h-4 w-4 transition-transform ${showMore ? 'rotate-180' : ''}`} />
        </button>
        <SpecialLight open={showMore} arc={arc} moon={moon} tz={tz} />
      </div>
    </section>
  );
}

function SunPicture({ arc }: { arc: SunArc }) {
  const uid = useId();
  const sun = arc.phase === 'day' ? point(arc.progress, ARC) : null;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="block w-full" aria-hidden="true">
      <defs>
        {/* Dawn glow on the left, sunset glow on the right, the day in between */}
        <linearGradient id={`${uid}-sky`} x1="0" y1="0" x2="1" y2="0">
          {arc.phase === 'day' ? (
            <>
              <stop offset="0" stopColor="#ff9d66" />
              <stop offset="0.22" stopColor="#6aa6e0" />
              <stop offset="0.5" stopColor="#2f86dd" />
              <stop offset="0.76" stopColor="#7d7fd0" />
              <stop offset="1" stopColor="#ff7d74" />
            </>
          ) : (
            <>
              <stop offset="0" stopColor="#3a3580" />
              <stop offset="0.5" stopColor="#141d52" />
              <stop offset="1" stopColor="#33255f" />
            </>
          )}
        </linearGradient>
        <linearGradient id={`${uid}-top`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#0a2b6b" stopOpacity="0.6" />
          <stop offset="1" stopColor="#0a2b6b" stopOpacity="0" />
        </linearGradient>
        <radialGradient id={`${uid}-glow`}>
          <stop offset="0" stopColor="#fff3c4" stopOpacity="0.95" />
          <stop offset="0.35" stopColor="#ffdf8a" stopOpacity="0.5" />
          <stop offset="1" stopColor="#ffdf8a" stopOpacity="0" />
        </radialGradient>
      </defs>
      <rect width={W} height={H - 10} fill={`url(#${uid}-sky)`} />
      <rect width={W} height={H - 10} fill={`url(#${uid}-top)`} />
      {arc.phase !== 'day' && STARS.map(([x, y, r]) => <circle key={x} cx={x} cy={y} r={r} fill="#fff" opacity="0.85" />)}
      <path
        d={arcPath(0, 1, ARC)}
        fill="none"
        stroke="#fff"
        strokeOpacity="0.6"
        strokeWidth="2"
        strokeDasharray="1 7"
        strokeLinecap="round"
      />
      {arc.progress > 0.002 && (
        <path
          d={arcPath(0, arc.progress, ARC)}
          fill="none"
          stroke="#fff4cf"
          strokeWidth="3.5"
          strokeLinecap="round"
          pathLength="1"
          className="sd-way"
        />
      )}
      {arc.rainSegments.map((seg, i) => (
        <path
          key={i}
          d={arcPath(seg.from, seg.to, RAIN)}
          fill="none"
          stroke="#e0f2fe"
          strokeWidth="4"
          strokeDasharray="0.1 8"
          strokeLinecap="round"
        />
      ))}
      {sun && (
        <g style={{ transform: `translate(${sun[0]}px, ${sun[1]}px)` }}>
          <circle r="42" fill={`url(#${uid}-glow)`} />
          <g className={css['sd-rays']}>
            {RAYS.map((angle) => (
              <path
                key={angle}
                d="M0-16V-21"
                stroke="#fff3c4"
                strokeWidth="3"
                strokeLinecap="round"
                transform={`rotate(${angle})`}
              />
            ))}
          </g>
          <circle r="11.5" fill="#ffe08a" />
          <circle cx="-3" cy="-3.500" r="5" fill="#fff6d8" opacity="0.8" />
        </g>
      )}
      <path d="M0 104C34 92 58 95 92 104S150 98 184 105S262 90 320 102V132H0Z" className={css['sd-hill-far']} />
      <path d="M0 113C48 104 92 110 140 114S246 106 320 114V132H0Z" className={css['sd-hill']} />
    </svg>
  );
}

interface LightProps {
  open: boolean;
  arc: SunArc;
  moon: ReturnType<typeof getMoonPhase>;
  tz: string;
}

function SpecialLight({ open, arc, moon, tz }: LightProps) {
  const [mounted, list] = usePresence(open, slideLight);
  const light = lightHours(arc.sunrise, arc.sunset);
  const spans = (times: { from: Date; to: Date }[]) =>
    times.map((s, i) => <dd key={i}>{`${formatTime(s.from, tz)}–${formatTime(s.to, tz)}`}</dd>);

  if (!mounted) return null;
  return (
    <dl ref={list} className={css['sd-light']}>
      <StillWhenClosed open={open}>
        <div>
          <dt>{moon.name}</dt>
          <dd>{t`zu ${moon.illumination} % beleuchtet`}</dd>
        </div>
        <div>
          <dt>{t`Goldene Stunde`}</dt>
          {spans(light.golden)}
        </div>
        <div>
          <dt>{t`Blaue Stunde`}</dt>
          {spans(light.blue)}
        </div>
      </StillWhenClosed>
    </dl>
  );
}
