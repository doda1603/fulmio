import { useEffect, useEffectEvent, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal, flushSync } from 'react-dom';
import { loadConsensusWeightsForLocation } from '$lib/consensusWeightsService';
import { useReducedMotion } from '$lib/react/reducedMotion';
import { useStore } from '$lib/react/useStore';
import { minuteClock } from '$lib/weather/clock';
import { dataAgeLabel, fetchedAtLabel } from '$lib/weather/dataAge';
import { adjacentPage } from '$lib/weather/gestures';
import { horizontalSwipe } from '$lib/weather/horizontalSwipe';
import { buildHourlyOnly } from '$lib/weather/hourlyMiniTimeline';
import { isMetnoNordicCoverage, METNO_NORDIC_OUT_OF_COVERAGE_MESSAGE, WEATHER_MODEL_OPTIONS } from '$lib/weather/models';
import { resolveTideAvailability } from '$lib/weather/tideAvailability';
import type { WeatherData } from '$lib/weather/types';
import { isSevereWeatherMode, type ForecastSlotSelection } from '$lib/weather/virtualCurrent';
import { createWeatherSession, currentPageIndex, locationPages } from '$lib/weather/weatherSession';
import { WorldStage } from '$lib/weather/world/stage';
import { FavoritesFullscreen, type FavoritesFullscreenHandle } from './FavoritesFullscreen';
import { Icon } from './ui/Icon';
import { AddFavoriteDialog } from './weather/AddFavoriteDialog';
import { ShareSheet } from './weather/ShareSheet';
import { SimpleWeatherView } from './weather/simple/SimpleWeatherView';
import { WeatherHead } from './weather/WeatherHead';
import { WeatherPullToRefresh } from './weather/WeatherPullToRefresh';
import { WeatherSettingsSheet } from './weather/WeatherSettingsSheet';
import { WeatherFailed, WeatherLoading, WeatherWithoutPlace } from './weather/WeatherWaiting';
import { NatureShow } from './weather/world/NatureShow';
import { WeatherWorld } from './weather/world/WeatherWorld';

/** Hours the landscape runs through */
const WORLD_HOURS = 49;
const STALE_AFTER_MS = 30 * 60 * 1000;

const MODELS = WEATHER_MODEL_OPTIONS.map(({ id, label, description }) => ({ id, label, desc: description }));

const keyOf = (data: WeatherData | null) => (data ? `${data.location.latitude.toFixed(4)},${data.location.longitude.toFixed(4)}` : '');

export function WeatherApp() {
  const [session] = useState(createWeatherSession);
  const view = useSyncExternalStore(session.subscribe, session.getView);
  useEffect(() => session.start(), [session]);

  const now = useStore(minuteClock);
  const { data, location, loading, gpsLoading, error, panel } = view;
  const placeKey = keyOf(data);

  // The selected hour belongs to its place and is immediately "now" again after changing places
  const [selection, setSelection] = useState<{ key: string; slot: ForecastSlotSelection }>({ key: '', slot: null });
  const selectedSlot = selection.key === placeKey ? selection.slot : null;

  // Sharing opens a sheet with a preview of the weather image, the text remains there as a second way
  const [sharing, setSharing] = useState(false);
  const [savingFavorite, setSavingFavorite] = useState(false);
  // Once opened, the list of places stays in place and is there right away next time
  const [favorites, setFavorites] = useState<'never' | 'open' | 'closed'>('never');
  const favoritesList = useRef<FavoritesFullscreenHandle>(null);

  const hasTides = useTides(data, placeKey);
  useConsensusWeights(data, location?.name);

  // The page mixes the consensus into the hours and reports them here, so that sky and effects
  // match the selected hour in the header. They apply only to the data they were computed
  // from (the same "now").
  const [mixedHours, setMixedHours] = useState<WeatherData | null>(null);
  const skyData = mixedHours && mixedHours.current === data?.current ? mixedHours : data;

  // Landscape behind the page: the hour strip drives it. If a large chart is open further
  // down, it draws less often so that dragging in the chart stays smooth.
  const [stage] = useState(() => new WorldStage());
  const worldPoints = skyData ? buildHourlyOnly(skyData, WORLD_HOURS, now) : [];
  const [heavyChart, setHeavyChart] = useState(false);

  // Data timestamp from the actual fetch (not the time of display)
  const fetchedAt = data?.fetchedAt ?? null;
  const age = {
    time: fetchedAtLabel(fetchedAt, now),
    label: dataAgeLabel(fetchedAt, now),
    stale: fetchedAt !== null && now.getTime() - fetchedAt >= STALE_AFTER_MS,
  };

  const overlayOpen = favorites === 'open' || savingFavorite;
  const pages = locationPages(view);
  const canPage = pages.length > 1 && !overlayOpen;

  function goToNeighbour(step: 1 | -1) {
    if (!canPage) return;
    const next = adjacentPage(currentPageIndex(view), pages.length, step);
    if (next !== null) session.openPage(pages[next]);
  }

  const swipeArea = useSwipeBetweenPlaces(canPage && !!data, goToNeighbour);

  useShortcuts({
    onEscape: () => {
      if (savingFavorite) setSavingFavorite(false);
      else if (!overlayOpen) session.closePanels();
    },
    disabled: overlayOpen,
    onSearch: () => {
      flushSync(session.openSearch);
      document.querySelector<HTMLInputElement>('#weather-location-search input')?.focus();
    },
    onRefresh: loading || gpsLoading ? null : () => void session.refreshByGesture(),
    onStep: canPage ? goToNeighbour : null,
  });

  const model = view.model;
  const coverageWarning =
    data?.modelWarning ??
    (model === 'metno_nordic' && data && !isMetnoNordicCoverage(data.location.latitude, data.location.longitude) ? METNO_NORDIC_OUT_OF_COVERAGE_MESSAGE : null);

  return (
    <>
      <div className="max-w-7xl mx-auto">
        {/* Sky, mountains and lake at the top, below them the nature show matching the weather: lies behind the
            content of the whole page. The show stays fixed in the frame, the lake slides away in front of it
            while scrolling. */}
        <div className="pointer-events-none absolute inset-0 -z-10">
          <NatureShow stage={stage} economy={heavyChart} />
          <WeatherWorld data={skyData} points={worldPoints} stage={stage} economy={heavyChart} />
        </div>

        <WeatherHead
          view={view}
          session={session}
          age={age}
          favoritesOpen={favorites === 'open'}
          onFavorites={() => setFavorites(favorites === 'open' ? 'closed' : 'open')}
          onSaveFavorite={() => setSavingFavorite(true)}
          onShare={() => setSharing(true)}
        />

        <WeatherSettingsSheet
          open={panel === 'settings'}
          onClose={session.closePanels}
          models={MODELS}
          selectedModel={model}
          onModelChange={(event) => void session.selectModel(event.target.value || 'best_match')}
          modelCoverageWarning={coverageWarning}
          location={data?.location ?? null}
        />

        {data && <ShareSheet open={sharing} onClose={() => setSharing(false)} weatherData={data} />}

        {/* Content: swiping horizontally switches between the GPS location and favorites */}
        <div ref={swipeArea}>
          {data ? (
            <div className="relative z-10 pb-24">
              <SimpleWeatherView
                weatherData={data}
                stage={stage}
                points={worldPoints}
                officialWarnings={view.warnings}
                warningsStatus={view.warningsStatus}
                severeMode={isSevereWeatherMode(data)}
                hasTides={hasTides}
                selectedSlot={selectedSlot}
                onSlotSelect={(slot) => setSelection({ key: placeKey, slot })}
                onHourlyData={setMixedHours}
                onHeavyChart={setHeavyChart}
              />
            </div>
          ) : loading ? (
            <WeatherLoading stage={stage} />
          ) : error ? (
            <WeatherFailed stage={stage} session={session} message={error} startupFailed={view.startupFailed} loading={loading} gpsLoading={gpsLoading} />
          ) : (
            view.checkedStart && <WeatherWithoutPlace stage={stage} session={session} gpsLoading={gpsLoading} />
          )}
        </div>
      </div>

      {/* Pull down to refresh (only in the installed app) */}
      <WeatherPullToRefresh onRefresh={session.refreshByGesture} disabled={loading || gpsLoading || overlayOpen} />

      {/* The page frame is a stacking context (isolate), inside it the dialog and the list of places would lie
          below the app navigation. That is why they are attached to <body>. */}
      {savingFavorite &&
        location &&
        createPortal(
          <AddFavoriteDialog
            location={location}
            onSave={async (nickname) => {
              const failed = await session.saveFavorite(nickname);
              if (!failed) await favoritesList.current?.loadFavorites();
              return failed;
            }}
            onClose={() => setSavingFavorite(false)}
          />,
          document.body,
        )}

      {favorites !== 'never' &&
        createPortal(
          <div className="font-weather">
            <FavoritesFullscreen
              ref={favoritesList}
              isOpen={favorites === 'open'}
              currentLocation={location}
              selectedModel={model}
              onLocationSelected={session.selectLocation}
              onFavoriteAdded={session.favoritesChanged}
              onFavoriteRemoved={session.favoritesChanged}
              onClose={() => {
                setFavorites('closed');
                // The order may have changed in the list
                void session.loadFavorites();
              }}
            />
          </div>,
          document.body,
        )}
    </>
  );
}

/**
 * Tide card only if there really is tide data for the place: the coastal rectangles are
 * coarse, inland the expanded card would otherwise stay empty. Until that is settled, it is missing.
 */
function useTides(data: WeatherData | null, key: string): boolean {
  const [check, setCheck] = useState({ key: '', available: false });
  const lat = data?.location.latitude;
  const lon = data?.location.longitude;
  useEffect(() => {
    if (lat === undefined || lon === undefined) return;
    const controller = new AbortController();
    resolveTideAvailability(lat, lon, controller.signal).then(
      (available) => {
        if (!controller.signal.aborted && available !== null) setCheck({ key, available });
      },
      () => {},
    );
    return () => controller.abort();
  }, [lat, lon, key]);
  return check.key === key && check.available;
}

/** Depend only on place values: partial results delivered later must not restart the request */
function useConsensusWeights(data: WeatherData | null, placeName: string | undefined) {
  const lat = data?.location.latitude;
  const lon = data?.location.longitude;
  const elevation = data?.location.elevation;
  const name = placeName || data?.location.name || '';
  useEffect(() => {
    if (lat === undefined || lon === undefined) return;
    void loadConsensusWeightsForLocation(lat, lon, name, elevation);
  }, [lat, lon, name, elevation]);
}

/**
 * While swiping, the content follows the finger with damping, except with "Reduce Motion". Set directly on the
 * element, not through state: this comes with every finger movement.
 */
function useSwipeBetweenPlaces(enabled: boolean, onStep: (step: 1 | -1) => void) {
  const area = useRef<HTMLDivElement>(null);
  const calm = useReducedMotion();
  const step = useEffectEvent(onStep);

  useEffect(() => {
    const node = area.current;
    if (!node || !enabled) return;
    const follow = (dx: number) => {
      const shift = calm ? 0 : dx * 0.35;
      const resting = shift === 0;
      node.classList.toggle('transition-[transform,opacity]', resting);
      node.classList.toggle('duration-200', resting);
      node.style.transform = resting ? '' : `translateX(${shift}px)`;
      node.style.opacity = resting ? '' : String(1 - Math.min(0.35, Math.abs(shift) / 300));
    };
    follow(0);
    return horizontalSwipe(node, { onDrag: follow, onSwipe: (direction) => step(direction) });
  }, [enabled, calm]);

  return area;
}

function isTypingTarget(target: EventTarget | null): boolean {
  return target instanceof HTMLElement && (target.isContentEditable || !!target.closest('input, textarea, select'));
}

/** Controls with their own arrow key handling (map, sliders, lists) keep the keys */
const OWN_ARROWS = '.maplibregl-map, [role="slider"], [role="tablist"], [role="listbox"], [role="radiogroup"], [role="menu"]';

interface Shortcuts {
  onEscape: () => void;
  /** Something lies on top of the page: only Esc applies */
  disabled: boolean;
  onSearch: () => void;
  onRefresh: (() => void) | null;
  onStep: ((step: 1 | -1) => void) | null;
}

/** Keyboard shortcuts: / search a place, R refresh, ←/→ change place, Esc closes search and settings */
function useShortcuts({ onEscape, disabled, onSearch, onRefresh, onStep }: Shortcuts) {
  const onKeydown = useEffectEvent((event: KeyboardEvent) => {
    if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.key === 'Escape') {
      onEscape();
      return;
    }
    if (disabled || isTypingTarget(event.target)) return;

    if (event.key === '/') {
      event.preventDefault();
      onSearch();
    } else if (event.key === 'r' || event.key === 'R') {
      if (!onRefresh) return;
      event.preventDefault();
      onRefresh();
    } else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      if (!onStep || (event.target instanceof Element && event.target.closest(OWN_ARROWS))) return;
      event.preventDefault();
      onStep(event.key === 'ArrowRight' ? 1 : -1);
    }
  });

  useEffect(() => {
    window.addEventListener('keydown', onKeydown);
    return () => window.removeEventListener('keydown', onKeydown);
  }, []);
}
