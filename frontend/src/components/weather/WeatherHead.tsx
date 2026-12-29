import { t } from '@lingui/core/macro';
import { Fragment } from 'react';
import type { WeatherSession, WeatherView } from '$lib/weather/weatherSession';
import { canReturnHome, currentPageIndex, isDefaultShown, locationPages } from '$lib/weather/weatherSession';
import { LocationSearch } from '../LocationSearch';
import { Icon } from '../ui/Icon';
import { WeatherMenu, type WeatherMenuItem } from './WeatherMenu';

export interface DataAge {
  /** Data state as a time, or as it appears in the header ("gestern, 22:10") */
  time: string;
  label: string;
  stale: boolean;
}

interface Props {
  view: WeatherView;
  session: WeatherSession;
  age: DataAge;
  favoritesOpen: boolean;
  onFavorites: () => void;
  onSaveFavorite: () => void;
  onShare: () => void;
}

const ROUND_BUTTON =
  'h-11 w-11 shrink-0 items-center justify-center rounded-full text-gray-600 transition-colors hover:bg-gray-100 dark:text-gray-300 dark:hover:bg-white/10';

/**
 * Page header: place (opens the search), save it, from lg share and refresh; everything else
 * is in the menu
 */
export function WeatherHead({ view, session, age, favoritesOpen, onFavorites, onSaveFavorite, onShare }: Props) {
  const { data, location, loading, gpsLoading, refreshError, panel } = view;
  const busy = loading || gpsLoading;
  const needsRefresh = (!!refreshError && !!data) || age.stale;
  const refresh = () => void session.refreshCurrent({ force: true, newGpsFix: true });

  return (
    <header className="relative z-30">
      <div className="wx-head flex items-center gap-x-0.5 px-2 py-1.5 sm:gap-x-1.5 sm:px-3">
        <button
          type="button"
          onClick={session.toggleSearch}
          aria-expanded={panel === 'search'}
          aria-controls="weather-location-search"
          aria-keyshortcuts="/"
          title={t`Ort suchen (/)`}
          className="group flex min-h-14 min-w-0 flex-1 items-center gap-3 rounded-[1.25rem] px-2 py-1 text-left transition-colors hover:bg-gray-100 focus-visible:outline-2 focus-visible:outline-blue-500 dark:hover:bg-white/5"
        >
          <PlaceBadge view={view} />
          <PlaceName view={view} age={age} />
        </button>

        {location && !view.isFavorite && !isDefaultShown(view) && (
          <button
            type="button"
            onClick={onSaveFavorite}
            aria-label={t`Ort als Favorit speichern`}
            title={t`Als Favorit speichern`}
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-gray-500 transition-colors hover:bg-amber-50 hover:text-amber-600 dark:text-gray-400 dark:hover:bg-amber-500/10 dark:hover:text-amber-300"
          >
            <Icon name="star" className="h-[22px] w-[22px]" />
          </button>
        )}

        {/* Enough room from lg: share and refresh directly */}
        {data && (
          <button type="button" onClick={onShare} className={`hidden lg:flex ${ROUND_BUTTON}`} title={t`Wetter teilen`} aria-label={t`Wetter teilen`}>
            <Icon name="export" className="h-[22px] w-[22px]" />
          </button>
        )}
        <button
          type="button"
          onClick={refresh}
          disabled={busy}
          className={`relative hidden disabled:opacity-50 lg:flex ${ROUND_BUTTON}`}
          title={t`Aktualisieren (R)`}
          aria-label={t`Wetter aktualisieren`}
          aria-keyshortcuts="R"
        >
          <Icon name="arrows-clockwise" className={`h-[22px] w-[22px] ${loading ? 'animate-spin' : ''}`} />
          {needsRefresh && <span className="absolute right-2 top-2 h-2 w-2 rounded-full bg-amber-500 ring-2 ring-white dark:ring-zinc-900" aria-hidden="true" />}
        </button>

        <button
          type="button"
          onClick={onFavorites}
          aria-label={t`Meine Orte`}
          aria-expanded={favoritesOpen}
          title={t`Meine Orte`}
          className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full transition-colors ${
            favoritesOpen ? 'bg-gray-900 text-white dark:bg-white dark:text-gray-900' : 'text-gray-600 hover:bg-gray-100 dark:text-gray-300 dark:hover:bg-white/10'
          }`}
        >
          <Icon name="list-bullets" className="h-[22px] w-[22px]" />
        </button>

        <WeatherMenu items={menuItems(view, session, { needsRefresh, ageLabel: age.label, refresh, onShare })} attention={needsRefresh} />
      </div>

      <PageDots view={view} />

      {/* Refresh failed: the data stays, the notice blocks nothing */}
      {refreshError && data && (
        <div
          className="mt-2 flex items-center gap-3 rounded-2xl border border-amber-200/70 bg-amber-50 py-1 pl-3 pr-1 text-sm text-amber-900 dark:border-amber-800/50 dark:bg-amber-950/40 dark:text-amber-100"
          role="status"
          title={refreshError}
        >
          <Icon name="warning" className="h-5 w-5 text-amber-500" />
          <span className="min-w-0 flex-1 leading-snug">
            <span className="block font-medium">{age.time ? t`Aktualisierung fehlgeschlagen – Stand ${age.time}` : t`Aktualisierung fehlgeschlagen`}</span>{' '}
            <span className="block line-clamp-2 text-xs text-amber-800/80 dark:text-amber-200/70">{refreshError}</span>
          </span>
          <button
            type="button"
            onClick={() => void session.refreshCurrent({ force: true })}
            disabled={busy}
            className="min-h-11 shrink-0 rounded-xl px-3 font-semibold text-amber-900 transition-colors hover:bg-amber-100 disabled:opacity-50 dark:text-amber-100 dark:hover:bg-amber-900/40"
          >
            {t`Erneut versuchen`}
          </button>
        </div>
      )}

      {/* Lies over the landscape, so it stays put while searching */}
      {panel === 'search' && (
        <div id="weather-location-search" className="wx-sheet absolute inset-x-0 top-full mt-2 space-y-2 p-3">
          <LocationSearch placeholder={t`Stadt oder Ort suchen...`} onLocationSelected={session.selectLocation} disabled={loading} />
          <GpsAndHome view={view} session={session} />
        </div>
      )}
    </header>
  );
}

function PlaceBadge({ view: { showingGps, gpsLoading, location, defaultFavorite } }: { view: WeatherView }) {
  const isDefault = isDefaultShown({ location, defaultFavorite });
  const tone =
    showingGps || gpsLoading
      ? 'bg-cyan-100 text-cyan-700 dark:bg-cyan-900/50 dark:text-cyan-300'
      : isDefault
        ? 'bg-amber-100 text-amber-600 dark:bg-amber-900/50 dark:text-amber-300'
        : 'bg-white text-gray-600 shadow-sm dark:bg-zinc-800 dark:text-gray-300 dark:shadow-none';
  return (
    <span className={`relative flex h-10 w-10 shrink-0 items-center justify-center rounded-full ${tone}`} aria-hidden="true">
      {gpsLoading ? (
        <Icon name="crosshair" className="h-5 w-5 animate-pulse" />
      ) : location || showingGps ? (
        <Icon name={showingGps ? 'navigation-arrow' : isDefault ? 'star' : 'map-pin'} duotone className="h-5 w-5" />
      ) : (
        <Icon name="magnifying-glass" className="h-5 w-5" />
      )}
    </span>
  );
}

function PlaceName({ view, age }: { view: WeatherView; age: DataAge }) {
  const { location, showingGps, panel, checkedStart } = view;
  return (
    <span className="min-w-0 flex-1">
      {location ? (
        <>
          <span className="flex min-w-0 items-center gap-1.5">
            <span className="truncate text-lg font-semibold leading-tight tracking-tight text-gray-900 [font-stretch:108%] dark:text-white">{location.name}</span>
            {showingGps && (
              <span className="shrink-0 rounded-full bg-cyan-100 px-1.5 py-0.5 text-xs font-semibold text-cyan-700 dark:bg-cyan-900/50 dark:text-cyan-300">GPS</span>
            )}
            <Icon
              name="caret-down"
              className={`h-4 w-4 text-gray-400 transition-transform group-hover:text-gray-600 dark:text-gray-500 dark:group-hover:text-gray-300 ${
                panel === 'search' ? 'rotate-180' : ''
              }`}
            />
          </span>{' '}
          <DataStatus view={view} age={age} />
        </>
      ) : checkedStart ? (
        <span className="block truncate text-gray-500 dark:text-gray-400">{t`Ort auswählen…`}</span>
      ) : (
        <span className="block truncate text-gray-400">{t`Laden…`}</span>
      )}
      <span className="sr-only">{t`, Ort suchen`}</span>
    </span>
  );
}

const DOT = (
  <span className="shrink-0" aria-hidden="true">
    ·
  </span>
);

/** Second line: region and how old the data is */
function DataStatus({ view: { location, loading, data }, age }: { view: WeatherView; age: DataAge }) {
  const region = location?.admin1_name;
  return (
    <span className="mt-0.5 flex min-w-0 items-center gap-1.5 text-xs text-gray-500 dark:text-gray-400">
      {region && <span className="truncate">{region}</span>}
      {loading && data ? (
        <>
          {region && DOT}
          {/* Older data (on opening, the last state) names its time until the new data is there */}
          {age.stale && (
            <>
              <span className="shrink-0">
                <span className="hidden sm:inline">{t({ message: 'Stand', context: 'of the weather' })}</span> {age.label}
              </span>
              {DOT}
            </>
          )}
          {/* On the phone, only the short word fits next to "gestern, 22:10" */}
          <span className="min-w-0 animate-pulse truncate text-blue-600 dark:text-blue-400">
            <span className={age.stale ? 'sm:hidden' : 'hidden'}>{t`lädt neu…`}</span> <span className={age.stale ? 'hidden sm:inline' : ''}>{t`Wird aktualisiert…`}</span>
          </span>
        </>
      ) : (
        data?.fetchedAt != null && (
          <>
            {region && DOT}
            <span
              className={`inline-flex shrink-0 items-center gap-1 ${
                age.stale ? 'rounded-full bg-amber-100 px-1.5 py-px font-medium text-amber-800 dark:bg-amber-900/50 dark:text-amber-200' : ''
              }`}
              data-stale={age.stale ? 'true' : undefined}
              title={t`Datenstand ${age.time}`}
            >
              {age.stale && <Icon name="clock" className="h-3 w-3" />}
              <span className="hidden sm:inline">{t({ message: 'Stand', context: 'of the weather' })}</span> {`${age.label}${age.stale ? ` · ${t`veraltet`}` : ''}`}
            </span>
          </>
        )
      )}
    </span>
  );
}

/** Position among GPS place and favorites, reachable by swiping or ←/→ */
function PageDots({ view }: { view: WeatherView }) {
  const pages = locationPages(view);
  const current = currentPageIndex(view);
  if (pages.length <= 1 || current < 0) return null;
  return (
    <>
      <div className="mt-2.5 flex justify-center gap-1.5" aria-hidden="true">
        {pages.map((page, i) => (
          <span
            key={page.kind === 'gps' ? 'gps' : page.favorite.id}
            className={`h-1.5 rounded-full shadow-sm transition-all duration-200 ${i === current ? 'w-4 bg-white' : 'w-1.5 bg-white/50'}`}
          />
        ))}
      </div>
      <p className="sr-only">{t`Ort ${current + 1} von ${pages.length}, wischen oder Pfeiltasten wechseln den Ort`}</p>
    </>
  );
}

const WIDE_BUTTON = 'flex min-h-12 w-full items-center gap-3 rounded-xl border px-3 py-2 text-left transition-colors';
const WIDE_PLAIN = 'border-gray-200 bg-white text-gray-800 hover:bg-gray-50 dark:border-white/10 dark:bg-zinc-800 dark:text-gray-100 dark:hover:bg-zinc-700';

/** Below the place search: GPS on/off and the way back to the start place */
function GpsAndHome({ view, session }: { view: WeatherView; session: WeatherSession }) {
  const { useGps, gpsLoading } = view;
  return (
    <Fragment>
      <button
        type="button"
        onClick={session.toggleGps}
        disabled={gpsLoading}
        aria-pressed={useGps}
        className={`${WIDE_BUTTON} disabled:opacity-60 ${
          useGps ? 'border-cyan-300 bg-cyan-50 text-cyan-800 hover:bg-cyan-100 dark:border-cyan-800 dark:bg-cyan-950/40 dark:text-cyan-200 dark:hover:bg-cyan-900/40' : WIDE_PLAIN
        }`}
      >
        <Icon name="navigation-arrow" duotone className={`h-5 w-5 ${useGps ? '' : 'text-cyan-600 dark:text-cyan-400'}`} />
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-semibold">{useGps ? t`GPS-Standort ausschalten` : t`Aktuellen Standort verwenden`}</span>{' '}
          <span className="block text-xs text-gray-500 dark:text-gray-400">{useGps ? t`Danach gilt wieder dein Standard-Favorit` : t`Per GPS, wird als Startort gemerkt`}</span>
        </span>
      </button>
      {canReturnHome(view) && (
        <button type="button" onClick={session.returnToHome} className={`${WIDE_BUTTON} ${WIDE_PLAIN}`}>
          <Icon name="house" duotone className="h-5 w-5 text-teal-600 dark:text-teal-400" />
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-semibold">{t`Zurück zum Startort`}</span>{' '}
            <span className="block text-xs text-gray-500 dark:text-gray-400">{useGps ? t`Dein GPS-Standort` : t`Dein Standard-Favorit`}</span>
          </span>
        </button>
      )}
    </Fragment>
  );
}

/** Menu in the header: what has no room there depending on width, plus start place and settings */
function menuItems(
  view: WeatherView,
  session: WeatherSession,
  { needsRefresh, ageLabel, refresh, onShare }: { needsRefresh: boolean; ageLabel: string; refresh: () => void; onShare: () => void },
): WeatherMenuItem[] {
  const items: WeatherMenuItem[] = [
    {
      id: 'refresh',
      icon: 'arrows-clockwise',
      label: t`Aktualisieren`,
      hint: view.refreshError ? t`Letzter Versuch fehlgeschlagen` : ageLabel ? t({ message: `Stand ${ageLabel}`, context: 'of the weather' }) : undefined,
      hideFrom: 'lg',
      disabled: view.loading || view.gpsLoading,
      attention: needsRefresh,
      onSelect: refresh,
    },
  ];
  if (view.data) {
    items.push({ id: 'share', icon: 'export', label: t`Teilen`, hint: t`Als Bild oder Text`, hideFrom: 'lg', onSelect: onShare });
  }
  if (canReturnHome(view)) {
    items.push({
      id: 'home',
      icon: 'house',
      label: t`Zurück zum Startort`,
      hint: view.useGps ? t`GPS-Standort` : t`Standard-Favorit`,
      onSelect: () => void session.returnToHome(),
    });
  }
  items.push({ id: 'settings', icon: 'gear-six', label: t`Einstellungen`, hint: t`Modell, Push, Widget`, onSelect: session.openSettings });
  return items;
}
