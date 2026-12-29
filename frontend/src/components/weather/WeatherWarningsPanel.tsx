import { plural, t } from '@lingui/core/macro';
import { locale } from '$lib/i18n/language';
import { warningTitle, onlyInGerman } from '$lib/weather/warningText';
import { useState } from 'react';
import type { OfficialWarningsStatus, OfficialWeatherWarning } from '$lib/weather/officialWarnings';
import { Icon } from '../ui/Icon';
import { IconBadge } from '../ui/IconBadge';

interface Props {
  /** Warnings from WeatherApp's loading process (the same request as the hazards). */
  warnings: OfficialWeatherWarning[];
  status: OfficialWarningsStatus;
  /** Visible only with active warnings, at most two, text only on tap. */
  compact?: boolean;
}

/** DWD warning levels: 1 yellow, 2 orange, 3 red, 4 violet (CAP severity Minor…Extreme). */
type SeverityStyle = {
  level: number;
  label: string;
  card: string;
  bar: string;
  badge: string;
};

function severityStyle(severity: string): SeverityStyle {
  switch (severity.toLowerCase()) {
    case 'extreme':
      return {
        level: 4,
        label: t`Extremes Unwetter`,
        card: 'bg-purple-50 dark:bg-purple-950/40 border-purple-300 dark:border-purple-700/70',
        bar: 'bg-purple-600 dark:bg-purple-400',
        badge: 'bg-purple-700 text-white',
      };
    case 'severe':
      return {
        level: 3,
        label: t`Unwetter`,
        card: 'bg-red-50 dark:bg-red-950/40 border-red-300 dark:border-red-700/70',
        bar: 'bg-red-600 dark:bg-red-400',
        badge: 'bg-red-600 text-white',
      };
    case 'moderate':
      return {
        level: 2,
        label: t`Markantes Wetter`,
        card: 'bg-orange-50 dark:bg-orange-950/40 border-orange-300 dark:border-orange-700/70',
        bar: 'bg-orange-500 dark:bg-orange-400',
        badge: 'bg-orange-500 text-white',
      };
    case 'minor':
      return {
        level: 1,
        label: t`Wetterwarnung`,
        card: 'bg-yellow-50 dark:bg-yellow-950/30 border-yellow-300 dark:border-yellow-700/60',
        bar: 'bg-yellow-400 dark:bg-yellow-400',
        badge: 'bg-yellow-300 text-yellow-950',
      };
    default:
      return {
        level: 0,
        label: t`Vorabinformation`,
        card: 'bg-sky-50 dark:bg-sky-950/30 border-sky-200 dark:border-sky-800/60',
        bar: 'bg-sky-400 dark:bg-sky-500',
        badge: 'bg-sky-100 text-sky-900 dark:bg-sky-900/60 dark:text-sky-100',
      };
  }
}

/** CAP time → Date; empty or zero times (0001-01-01) count as unknown. */
function parseTime(value: string | undefined): Date | null {
  if (!value) return null;
  const d = new Date(value);
  if (Number.isNaN(d.getTime()) || d.getFullYear() < 2000) return null;
  return d;
}

function formatTime(d: Date): string {
  return d.toLocaleString(locale, {
    weekday: 'short',
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function periodLabel(w: OfficialWeatherWarning): string {
  const onset = parseTime(w.onset);
  const expires = parseTime(w.expires);
  if (onset && expires) return t`${formatTime(onset)} – ${formatTime(expires)} Uhr`;
  if (onset) return t`ab ${formatTime(onset)} Uhr`;
  if (expires) return t`bis ${formatTime(expires)} Uhr`;
  return t`Zeitraum nicht angegeben`;
}

function isActiveNow(w: OfficialWeatherWarning): boolean {
  const onset = parseTime(w.onset);
  return !onset || onset.getTime() <= Date.now();
}

export function WeatherWarningsPanel({ warnings: allWarnings, status, compact = false }: Props) {
  const shown = allWarnings.filter((x) => !x.headline?.toUpperCase().includes('AUFHEBUNG'));
  const warnings = shown.filter((x) => x.scope !== 'country');
  /** Abroad: these do not reliably match the place, so they are collapsed and only shown with their region. */
  const elsewhere = shown.filter((x) => x.scope === 'country');
  const loading = status === 'loading';
  // Kept here, not in the list: it goes while warnings load again, what was open stays open
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});
  const maxVisible = compact ? 2 : 6;

  function toggleExpanded(id: string) {
    setExpandedIds((last) => ({ ...last, [id]: !last[id] }));
  }

  return (
    <>
      {loading ? (
        !compact && <Loading />
      ) : warnings.length > 0 ? (
        <LocalWarnings
          warnings={warnings}
          maxVisible={maxVisible}
          compact={compact}
          expandedIds={expandedIds}
          onToggle={toggleExpanded}
        />
      ) : (
        !compact && <NoWarnings failed={status === 'failed'} />
      )}

      {!loading && elsewhere.length > 0 && (
        <details className="wx-card mt-3 px-4 py-3 sm:px-5">
          <summary className="flex min-h-11 cursor-pointer items-center text-sm font-medium text-gray-700 dark:text-gray-200">
            {t`Weitere Warnungen in diesem Land (${elsewhere.length})`}
          </summary>
          {/* Without bullets VoiceOver no longer announces a list, the role brings it back */}
          {/* eslint-disable-next-line jsx-a11y/no-redundant-roles */}
          <ul className="mt-2 space-y-2" role="list">
            {elsewhere.slice(0, maxVisible * 3).map((w) => (
              <li key={w.id} className="text-xs leading-snug text-gray-700 dark:text-gray-300">
                <span className="font-semibold">{w.area || w.event}:</span> {warningTitle(w)} · {severityStyle(w.severity).label}
              </li>
            ))}
          </ul>
        </details>
      )}
    </>
  );
}

function Loading() {
  return (
    <div className="flex items-center gap-3 wx-card px-4 py-3 sm:px-5" role="status">
      <span
        className="h-4 w-4 shrink-0 rounded-full border-2 border-gray-300 border-t-transparent animate-spin dark:border-zinc-600 dark:border-t-transparent"
        aria-hidden="true"
      />
      <p className="text-sm text-gray-500 dark:text-gray-400">{t`Amtliche Warnungen werden geladen…`}</p>
    </div>
  );
}

function NoWarnings({ failed }: { failed: boolean }) {
  return (
    <div className="flex items-center gap-3 wx-card px-4 py-3 sm:px-5" role="status">
      {failed ? (
        <>
          <Icon name="warning" className="h-5 w-5 text-amber-500 dark:text-amber-400" />
          <p className="text-sm text-gray-600 dark:text-gray-300">
            {t`Amtliche Warnungen konnten nicht geladen werden.`}{' '}
            <span className="text-gray-500 dark:text-gray-400">{t`Bitte später erneut versuchen.`}</span>
          </p>
        </>
      ) : (
        <>
          <span
            className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300"
            aria-hidden="true"
          >
            <Icon name="check" className="h-3.5 w-3.5" />
          </span>
          <p className="text-sm text-gray-600 dark:text-gray-300">{t`Keine amtlichen Warnungen für diesen Ort`}</p>
        </>
      )}
    </div>
  );
}

interface LocalWarningsProps {
  warnings: OfficialWeatherWarning[];
  maxVisible: number;
  compact: boolean;
  expandedIds: Record<string, boolean>;
  onToggle: (id: string) => void;
}

function LocalWarnings({ warnings, maxVisible, compact, expandedIds, onToggle }: LocalWarningsProps) {
  const hidden = warnings.length - maxVisible;
  return (
    <section className="wx-card p-4 sm:p-5" aria-label={t`Amtliche Unwetterwarnungen`}>
      <div className="flex items-center justify-between gap-3 mb-3">
        <h3 className="text-lg font-semibold tracking-tight text-gray-800 dark:text-gray-100 flex items-center gap-3 min-w-0">
          <IconBadge name="warning" className="bg-amber-50 text-amber-600 dark:bg-amber-900/30 dark:text-amber-400" />
          <span className="truncate">{t`Wetterwarnungen`}</span>
        </h3>
        <span className="shrink-0 rounded-full bg-gray-100 dark:bg-zinc-800 px-2.5 py-1 text-xs font-medium text-gray-600 dark:text-gray-300">
          {t`${warnings.length} aktiv`}
        </span>
      </div>

      {/* Without bullets VoiceOver no longer announces a list, the role brings it back */}
      {/* eslint-disable-next-line jsx-a11y/no-redundant-roles */}
      <ul className="space-y-2.5" role="list">
        {warnings.slice(0, maxVisible).map((w) => (
          <Warning key={w.id} warning={w} compact={compact} expanded={!!expandedIds[w.id]} onToggle={() => onToggle(w.id)} />
        ))}
      </ul>

      {hidden > 0 && (
        <p className="mt-3 text-xs text-gray-500 dark:text-gray-400">
          {plural(hidden, { one: '+ # weitere Warnung für diesen Ort', other: '+ # weitere Warnungen für diesen Ort' })}
        </p>
      )}
    </section>
  );
}

interface WarningProps {
  warning: OfficialWeatherWarning;
  compact: boolean;
  expanded: boolean;
  onToggle: () => void;
}

function Warning({ warning: w, compact, expanded, onToggle }: WarningProps) {
  const sev = severityStyle(w.severity);
  const hasMore = compact
    ? !!(w.description || w.instruction)
    : !!w.instruction || (w.description?.length ?? 0) > 160;

  return (
    <li className={`warning-card relative overflow-hidden rounded-2xl border pl-4 pr-3 py-3 sm:pr-4 ${sev.card}`}>
      <span className={`absolute inset-y-0 left-0 w-1.5 ${sev.bar}`} aria-hidden="true" />

      <div className="flex flex-wrap items-center gap-1.5 mb-1.5">
        <span
          className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-xs font-bold uppercase tracking-wide ${sev.badge}`}
        >
          {sev.level > 0 ? (
            <>
              <span className="flex items-end gap-px" aria-hidden="true">
                {[1, 2, 3, 4].map((step) => (
                  <span
                    key={step}
                    className={`w-[3px] rounded-[1px] bg-current ${step <= sev.level ? 'opacity-100' : 'opacity-30'}`}
                    style={{ height: 3 + step * 2 }}
                  />
                ))}
              </span>
              {t`Stufe ${sev.level}`}
            </>
          ) : (
            t`Info`
          )}
        </span>
        <span className="text-xs font-semibold text-gray-800 dark:text-gray-100">{sev.label}</span>
        {!isActiveNow(w) && <span className="text-xs font-medium text-gray-500 dark:text-gray-400">· {t`angekündigt`}</span>}
      </div>

      <p className="text-sm font-semibold leading-snug text-gray-900 dark:text-gray-50 break-words">{warningTitle(w)}</p>
      {w.area && <p className="mt-0.5 text-xs text-gray-700 dark:text-gray-300">{w.area}</p>}

      <p className="mt-1 flex items-start gap-1.5 text-xs text-gray-700 dark:text-gray-300">
        <Icon name="clock" className="mt-px h-3.5 w-3.5" />
        <span className="tabular-nums">{periodLabel(w)}</span>
      </p>

      {onlyInGerman(w) && w.description && (!compact || expanded) && (
        <p className="mt-2 text-xs font-semibold text-gray-700 dark:text-gray-300">{t`Text des Deutschen Wetterdiensts, nur auf Deutsch:`}</p>
      )}
      {w.description && (!compact || expanded) && (
        <p
          className={`mt-2 text-xs leading-relaxed text-gray-700 dark:text-gray-300 break-words ${expanded ? '' : 'line-clamp-3'}`}
          lang={onlyInGerman(w) ? 'de' : undefined}
        >
          {w.description}
        </p>
      )}
      {expanded && w.instruction && (
        <p className="mt-2 text-xs leading-relaxed text-gray-700 dark:text-gray-300 break-words">
          <span className="font-semibold">{t`Verhaltenshinweis:`}</span> <span lang={onlyInGerman(w) ? 'de' : undefined}>{w.instruction}</span>
        </p>
      )}

      <div className="mt-1 flex flex-wrap items-center justify-between gap-x-3">
        <p className="text-xs text-gray-500 dark:text-gray-400">
          {w.official ? t`Amtliche Warnung` : t`Hinweis`} · {w.source || 'DWD'}
        </p>
        {hasMore && (
          <button
            type="button"
            className="-mr-2 min-h-11 px-2 text-xs font-semibold text-gray-700 underline-offset-2 hover:underline dark:text-gray-200"
            aria-expanded={expanded}
            onClick={onToggle}
          >
            {expanded ? t`Weniger anzeigen` : t`Details anzeigen`}
          </button>
        )}
      </div>
    </li>
  );
}
