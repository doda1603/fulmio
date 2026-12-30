// What happens on the weather page, without an interface: start place, loading and reloading, GPS,
// favorites, refreshing. The page reads the state with `getView` and listens with `subscribe`.
// Almost every step waits for the network, positioning or the backend, and in that time the user
// may have chosen something else: afterwards the current state always counts, not the one from the start.

import { t } from '@lingui/core/macro';
import { authService, currentUser } from '../authService';
import { FavoritesService, type FavoriteLocation } from '../favoritesService';
import type { Location } from '../geocodingService';
import { GeolocationService, type GeoPosition } from '../geolocationService';
import { afterBackendWake } from '../net/backendWake';
import { toast } from '../ui/toast';
import { toWeatherErrorMessage, WEATHER_NETWORK_ERROR_MESSAGE, WeatherService, type WeatherData } from '../weatherService';
import { hereAt, nameOf, withPlace } from './herePlace';
import { applyOfficialHazards } from './mergeOfficialHazards';
import { WEATHER_MODEL_OPTIONS } from './models';
import { fetchWarningsForPlace, type OfficialWarningsStatus, type OfficialWeatherWarning } from './officialWarnings';
import { withRadarNowcast } from './radarNowcast';
import { dropStartSnapshot, loadStartSnapshot, saveStartSnapshot, type StartSnapshot } from './startSnapshot';
import { applySunshine, fetchSunshine, type SunshinePayload } from './sunshine';

const RESUME_REFRESH_AFTER_MS = 10 * 60 * 1000;
const AUTO_REFRESH_MS = 15 * 60 * 1000;
const WARNINGS_TIMEOUT_MS = 8000;
const AIR_QUALITY_TIMEOUT_MS = 10000;
const REMEMBER_AFTER_MS = 300;

export interface WeatherView {
  data: WeatherData | null;
  /** Displayed place */
  location: Location | null;
  loading: boolean;
  /** Error without existing data (full screen) */
  error: string | null;
  /** Error while refreshing existing data (note in the header) */
  refreshError: string | null;
  /** Default place could not be loaded at start (network/server): "Erneut versuchen" restarts the start */
  startupFailed: boolean;
  /** Prevents the empty state from showing briefly before the start check is done */
  checkedStart: boolean;
  /** Official warnings for the displayed place, from the same fetch as the hazards */
  warnings: OfficialWeatherWarning[];
  warningsStatus: OfficialWarningsStatus;
  model: string;
  defaultFavorite: FavoriteLocation | null;
  /** In the order of the favorites list, for paging */
  favorites: FavoriteLocation[];
  isFavorite: boolean;
  useGps: boolean;
  gpsLoading: boolean;
  gpsPosition: GeoPosition | null;
  /** true as long as the displayed place comes from the GPS measurement */
  showingGps: boolean;
  /** Place search and settings: at most one is open */
  panel: 'search' | 'settings' | null;
}

export type LocationPage = { kind: 'gps' } | { kind: 'favorite'; favorite: FavoriteLocation };

type PagesOf = Pick<WeatherView, 'useGps' | 'favorites' | 'showingGps' | 'location'>;

/** Places that swiping and ←/→ page between: the GPS place comes first. */
export function locationPages({ useGps, favorites }: PagesOf): LocationPage[] {
  const pages: LocationPage[] = favorites.map((favorite) => ({ kind: 'favorite', favorite }));
  return useGps ? [{ kind: 'gps' }, ...pages] : pages;
}

/** Position of the displayed place in it, -1 if it is not part of it. */
export function currentPageIndex(view: PagesOf): number {
  if (view.showingGps) return view.useGps ? 0 : -1;
  const { location } = view;
  if (!location) return -1;
  return locationPages(view).findIndex((page) => page.kind === 'favorite' && samePlace(page.favorite.location, location));
}

export function samePlace(a: Location, b: Location): boolean {
  return a.latitude === b.latitude && a.longitude === b.longitude;
}

export function isDefaultShown({ defaultFavorite, location }: Pick<WeatherView, 'defaultFavorite' | 'location'>): boolean {
  return !!defaultFavorite && !!location && samePlace(location, defaultFavorite.location);
}

/** "Start": GPS active and another place shown, or a default favorite exists and is not shown */
export function canReturnHome(view: WeatherView): boolean {
  if (!view.location) return false;
  if (view.useGps) return !!view.gpsPosition && !view.showingGps;
  return !!view.defaultFavorite && !isDefaultShown(view);
}

function sameCoordinates(a: WeatherData | null, b: WeatherData): a is WeatherData {
  return !!a && a.location.latitude.toFixed(4) === b.location.latitude.toFixed(4) && a.location.longitude.toFixed(4) === b.location.longitude.toFixed(4);
}

/** Radar fields that stay when the same place is refreshed, until the new radar is there */
const RADAR_CARRY_KEYS = ['nowcastSteps', 'precipSourceUntil', 'precipInsight', 'nowcastPrecipType', 'thunderstormCells'] as const;

function radarOf(data: WeatherData): Partial<WeatherData> {
  if ((data.nowcastSteps?.length ?? 0) === 0) return {};
  return Object.fromEntries(RADAR_CARRY_KEYS.map((key) => [key, data[key]]));
}

function isAbortError(err: unknown): boolean {
  return err instanceof DOMException && (err.name === 'AbortError' || err.name === 'TimeoutError');
}

const messageOf = (err: unknown, fallback: string) => (err instanceof Error ? err.message : fallback);

interface FetchOptions {
  force?: boolean;
  /** Marks the place as the GPS place after success */
  gps?: boolean;
  /** The error appears as a note in the header instead of as a message */
  refresh?: boolean;
  /** The place with its name, on its way from the server. Null if it stays without one. */
  naming?: Promise<Location | null>;
}

export type WeatherSession = ReturnType<typeof createWeatherSession>;

export function createWeatherSession() {
  let view: WeatherView = {
    data: null,
    location: null,
    loading: true,
    error: null,
    refreshError: null,
    startupFailed: false,
    checkedStart: false,
    warnings: [],
    warningsStatus: 'loading',
    model: 'best_match',
    defaultFavorite: null,
    favorites: [],
    isFavorite: false,
    useGps: false,
    gpsLoading: false,
    gpsPosition: null,
    showingGps: false,
    panel: null,
  };
  const listeners = new Set<() => void>();

  function set(change: Partial<WeatherView>) {
    view = { ...view, ...change };
    for (const listener of [...listeners]) listener();
  }

  let requestCounter = 0;
  let activeRequestId = 0;
  // Aborts the follow-up loading (radar, warnings, air quality) of the previous request
  let activeController: AbortController | null = null;
  // Last sun mix: stays when the same place is refreshed, until the new one is there
  let lastSunshine: SunshinePayload | null = null;

  /**
   * Loads the weather. On errors existing data and place are kept:
   * `refresh` → note in the header, change of place → toast, without data → full-screen error.
   *
   * The model data is shown immediately (without air quality). Radar, official
   * warnings and air quality then load in parallel and are worked in as they arrive;
   * their errors stay silent. A new request aborts the previous one.
   * Neither does it wait for the name of the GPS place (`naming`), only the warnings do.
   * The result (`true`) refers only to the model data.
   */
  async function fetchWeather(location: Location, options: FetchOptions = {}): Promise<boolean> {
    const requestId = ++requestCounter;
    activeRequestId = requestId;
    activeController?.abort();
    const controller = new AbortController();
    activeController = controller;
    const { signal } = controller;
    const isCurrent = () => requestId === activeRequestId && !signal.aborted;
    const { model } = view;

    let place = location;
    /** Shows the place once its weather is there, and again when it gets its name */
    let show: (() => void) | null = null;
    const naming = options.naming?.then((named) => {
      if (!named || !isCurrent()) return;
      place = named;
      show?.();
    });

    set({ loading: true });
    let data: WeatherData;
    try {
      data = await WeatherService.fetchWeatherForLocation(location, { force: options.force, model, includeAirQuality: false });
    } catch (err) {
      if (!isCurrent()) return false;
      showFailure(toWeatherErrorMessage(err), location, options);
      return false;
    }
    if (!isCurrent()) return false;

    const publish = showForecast(data, controller, isCurrent, () => place, naming);
    show = () => {
      publish();
      set({ location: place });
      lastLoaded = { data: withPlace(data, place), location: place, model, gps: !!options.gps };
      rememberStart();
      // Asks the backend and must not hold up the finished fetch
      void updateFavoriteStatus();
    };
    set({ showingGps: !!options.gps, error: null, refreshError: null, startupFailed: false, loading: false });
    show();
    return true;
  }

  function showFailure(message: string, location: Location, { refresh }: FetchOptions) {
    // The follow-up loading of the place still shown was aborted with this request
    const warningsStatus = view.data && view.warningsStatus === 'loading' ? 'failed' : view.warningsStatus;
    set({ loading: false, warningsStatus });
    if (!view.data) set({ error: message });
    else if (refresh) set({ refreshError: message });
    else toast.error(t`Wetter für ${location.name || t`diesen Ort`} konnte nicht geladen werden`);
  }

  /** Shows the model data immediately and works in whatever comes afterwards. Returns how to show it once more. */
  function showForecast(data: WeatherData, controller: AbortController, isCurrent: () => boolean, place: () => Location, naming?: Promise<void>): () => void {
    const { signal } = controller;
    const { latitude, longitude } = data.location;

    // Refresh of the same place: keep existing warnings, air quality and radar
    // until the new ones are there (no flicker, the radar map stays on auto refresh)
    const before = sameCoordinates(view.data, data) ? view.data : null;
    const radarCarry = before ? radarOf(before) : {};
    let radarData = data;
    let radarSettled = false;
    let airQuality = data.airQuality ?? before?.airQuality;
    let warnings: OfficialWeatherWarning[] | null = before && view.warningsStatus === 'ok' ? view.warnings : null;
    let sunshine: SunshinePayload | null = before ? lastSunshine : null;

    // Puts the partial results together; hazards are mixed anew with the warnings
    const publish = () => {
      if (!isCurrent()) return;
      let next: WeatherData = radarSettled ? radarData : { ...radarData, ...radarCarry };
      if (sunshine) next = applySunshine(next, sunshine);
      if (airQuality) next = { ...next, airQuality };
      if (warnings) next = applyOfficialHazards(next, warnings);
      set({ data: withPlace(next, place()) });
    };

    if (!before || view.warningsStatus !== 'ok') set({ warnings: [], warningsStatus: 'loading' });

    // What comes from our own backend waits at start until it is awake: otherwise the
    // short time limits would run out before it answers, and radar and warnings would be missing
    const tasks = [
      afterBackendWake(() => withRadarNowcast(data, signal)).then(
        (merged) => {
          radarData = merged;
          radarSettled = true;
          publish();
        },
        (err: unknown) => {
          console.warn('Radar-Nowcast nicht eingearbeitet:', err);
          radarSettled = true;
          publish();
        },
      ),
      // Which service warns depends on the country, and that comes with the name
      afterBackendWake(async () => {
        await naming;
        return fetchWarningsForPlace(withPlace(data, place()).location, signal, WARNINGS_TIMEOUT_MS);
      }).then(
        (list) => {
          if (!isCurrent()) return;
          // Warnings from other regions of the country are only in the panel, not in the hazards.
          warnings = list.filter((w) => w.scope !== 'country');
          set({ warnings: list, warningsStatus: 'ok' });
          publish();
        },
        (err: unknown) => {
          if (!isCurrent()) return;
          if (!isAbortError(err)) console.warn('Amtliche Warnungen nicht geladen:', err);
          set({ warningsStatus: 'failed' });
        },
      ),
      WeatherService.fetchAirQuality(latitude, longitude, { signal, timeoutMs: AIR_QUALITY_TIMEOUT_MS }).then(
        (aq) => {
          if (!aq) return;
          airQuality = aq;
          publish();
        },
        (err: unknown) => {
          if (!isAbortError(err)) console.warn('Luftqualität nicht geladen:', err);
        },
      ),
      afterBackendWake(() => (signal.aborted ? Promise.resolve(null) : fetchSunshine(latitude, longitude, signal))).then((payload) => {
        if (!payload || !isCurrent()) return;
        sunshine = payload;
        lastSunshine = payload;
        publish();
      }),
    ];
    void Promise.allSettled(tasks).then(() => {
      if (activeController === controller) activeController = null;
    });
    return publish;
  }

  // ---- Start place: the last weather stays on the device and is there immediately on opening ----
  // (lib/weather/startSnapshot.ts)

  // Last loaded forecast, before radar and warnings
  let lastLoaded: Pick<StartSnapshot, 'data' | 'location' | 'model' | 'gps'> | null = null;
  let rememberTimer: ReturnType<typeof setTimeout> | undefined;
  // Changed by the user on this page: a later response of the backend with the earlier state
  // does not reset it
  let touchedModel = false;
  // The user has picked a place themselves, the start no longer interferes
  let placeChosen = false;

  /** Remembers the loaded forecast if it belongs to the start place. false if not. */
  function rememberStart(): boolean {
    const user = authService.getUser();
    if (!user || !lastLoaded) return false;
    const { data, location, model, gps } = lastLoaded;
    if (gps !== !!user.use_gps_default) return false;
    const favorite = gps ? null : view.defaultFavorite;
    if (!gps && !(favorite && samePlace(favorite.location, location))) return false;
    // Only after drawing: the conversion costs a few milliseconds on a phone
    clearTimeout(rememberTimer);
    rememberTimer = setTimeout(() => {
      void saveStartSnapshot({ userId: user.id, model, gps, location, favorite, data });
    }, REMEMBER_AFTER_MS);
    return true;
  }

  function forgetStart() {
    clearTimeout(rememberTimer);
    void dropStartSnapshot();
  }

  /** New default favorite: the remembered start place moves with it or is dropped. */
  function setDefaultFavorite(favorite: FavoriteLocation | null) {
    const before = view.defaultFavorite;
    set({ defaultFavorite: favorite });
    const changed = !favorite || !before || !samePlace(before.location, favorite.location);
    if (changed && !rememberStart() && !authService.getUser()?.use_gps_default) forgetStart();
  }

  // ---- Choose place ----

  function selectLocation(location: Location) {
    placeChosen = true;
    set({ panel: null });
    void fetchWeather(location);
  }

  async function returnToHome(): Promise<void> {
    placeChosen = true;
    set({ panel: null });
    if (view.useGps && view.gpsPosition) {
      await fetchHere(view.gpsPosition);
      return;
    }
    await resetToDefault();
  }

  async function resetToDefault(): Promise<void> {
    set({ panel: null });
    if (view.defaultFavorite) {
      await fetchWeather(view.defaultFavorite.location);
      return;
    }

    // No default favorite: try to take the first favorite from the list
    try {
      const [first] = await FavoritesService.getFavorites();
      if (first) {
        // Take the first favorite and set it as the default
        setDefaultFavorite(first);
        await FavoritesService.setDefaultFavorite(first.id);
        await fetchWeather(first.location);
        return;
      }
    } catch (e) {
      console.warn('Konnte Favoriten nicht laden:', e);
    }

    // Really no favorites: show the empty view and ask the user to choose.
    // Invalidate running follow-up loading, otherwise it sets the old place again.
    activeController?.abort();
    activeRequestId = ++requestCounter;
    set({ loading: false, location: null, data: null, showingGps: false, refreshError: null, panel: 'search' });
  }

  function openPage(page: LocationPage) {
    if (page.kind === 'favorite') {
      selectLocation(page.favorite.location);
    } else if (view.gpsPosition) {
      void returnToHome();
    } else {
      placeChosen = true;
      void activateGps({ saveAsDefault: false });
    }
  }

  // ---- Refresh ----

  async function refreshWeather(force = false): Promise<boolean> {
    if (view.location) return fetchWeather(view.location, { force, gps: view.showingGps, refresh: true });
    if (view.defaultFavorite) return fetchWeather(view.defaultFavorite.location, { force, refresh: true });
    set({ loading: false });
    return false;
  }

  /**
   * Always refreshes the displayed place. A new positioning only happens
   * if the GPS place is currently shown (or there is no data at all yet).
   */
  async function refreshCurrent({ force = false, newGpsFix = false }: { force?: boolean; newGpsFix?: boolean } = {}): Promise<void> {
    if (view.useGps && (view.showingGps || !view.data)) {
      // Do not save the preference again
      await activateGps({ forceRefresh: newGpsFix, saveAsDefault: false, refresh: true });
    } else {
      await refreshWeather(force);
    }
  }

  /** Pull down and R: like the refresh button, after a failed start like "Erneut versuchen" */
  function refreshByGesture(): Promise<void> {
    return view.startupFailed ? retryStart() : refreshCurrent({ force: true, newGpsFix: true });
  }

  function onResume() {
    if (document.hidden) return;
    const fetchedAt = view.data?.fetchedAt;
    if (fetchedAt == null || view.loading || view.gpsLoading) return;
    if (Date.now() - fetchedAt < RESUME_REFRESH_AFTER_MS) return;
    // Silently in the background: data stays visible, no loading screen
    void refreshCurrent({ newGpsFix: true });
  }

  /** Opened without network, the page shows the last state: refresh as soon as it is back. */
  function onOnline() {
    if (view.refreshError && view.data && !view.loading && !view.gpsLoading) void refreshCurrent({ newGpsFix: true });
    else onResume();
  }

  // ---- Model and favorites ----

  async function selectModel(model: string): Promise<void> {
    touchedModel = true;
    set({ model });
    // Load with the new model immediately, independent of saving
    void refreshWeather(true);
    try {
      await authService.updateWeatherModel(model);
    } catch (err) {
      toast.error(messageOf(err, t`Fehler beim Speichern des Wettermodells`));
    }
  }

  async function loadFavorites(): Promise<void> {
    const favorites = await FavoritesService.getFavorites();
    set({ favorites: FavoritesService.sortFavorites(favorites) });
  }

  async function updateFavoriteStatus(): Promise<void> {
    const { location } = view;
    if (!location) {
      set({ isFavorite: false });
      return;
    }
    const isFavorite = await FavoritesService.isFavorite(location);
    // Another place is shown by now: the result no longer belongs to it
    if (view.location === location) set({ isFavorite });
  }

  /** The favorites have changed, maybe the default too. */
  async function favoritesChanged(): Promise<void> {
    void loadFavorites();
    try {
      setDefaultFavorite(await FavoritesService.getDefaultFavorite());
      await updateFavoriteStatus();
    } catch (error) {
      console.error('Fehler beim Aktualisieren des Standard-Favoriten:', error);
    }
  }

  /** Saves the displayed place as a favorite. Returns the error sentence, null if it worked. */
  async function saveFavorite(nickname: string): Promise<string | null> {
    if (!view.location) return null;
    try {
      await FavoritesService.addFavorite(view.location, nickname || undefined);
      await updateFavoriteStatus();
      void favoritesChanged();
      return null;
    } catch (error) {
      return messageOf(error, t`Fehler beim Hinzufügen`);
    }
  }

  // ---- GPS ----

  /** Last place somebody was at, with its name */
  let lastHere: Location | null = null;

  /** Weather at the measured spot. The name of the place comes from the server meanwhile. */
  function fetchHere({ latitude, longitude }: GeoPosition, options: FetchOptions = {}): Promise<boolean> {
    const place = hereAt(latitude, longitude, lastHere);
    const naming = nameOf(place).then((named) => (named ? (lastHere = named) : null));
    return fetchWeather(place, { ...options, gps: true, naming });
  }

  /** false if positioning fails and the caller should fall back to another place. */
  async function activateGps({ forceRefresh = false, saveAsDefault = true, refresh = false } = {}): Promise<boolean> {
    // Only the button remembers GPS as the start place, the start itself does not
    if (saveAsDefault) placeChosen = true;
    if (!GeolocationService.isAvailable()) {
      toast.error(t`GPS ist in diesem Browser nicht verfügbar`);
      return false;
    }

    // Positioning can take seconds. If the user chooses another place
    // in that time (new request) or leaves the GPS place, the result must not load anymore.
    const startedAt = requestCounter;
    const wasShowingGps = view.showingGps;
    const superseded = () => requestCounter !== startedAt || (refresh && (!view.useGps || (wasShowingGps && !view.showingGps)));

    set({ gpsLoading: true });
    try {
      const position = await GeolocationService.getCurrentPosition({ forceRefresh, highAccuracy: false });
      set({ gpsPosition: position });
      // true: nothing left to do, callers should not fall back to another place either
      if (superseded()) return true;

      set({ useGps: true });
      // If the GPS place is already shown, a failure is only a failed refresh
      const ok = await fetchHere(position, { refresh: refresh || view.showingGps });
      if (saveAsDefault) await saveGpsDefault(true);
      return ok;
    } catch (err) {
      if (refresh && superseded()) return true;
      // Positioning failed while refreshing: refresh the displayed place anyway
      if (refresh && view.data) return await refreshWeather(false);
      toast.error(messageOf(err, t`GPS-Fehler`));
      set({ useGps: false });
      return false;
    } finally {
      set({ gpsLoading: false });
    }
  }

  async function saveGpsDefault(on: boolean): Promise<void> {
    try {
      await authService.updateUseGpsDefault(on);
      if (on) rememberStart();
    } catch (e) {
      console.warn('Konnte GPS-Einstellung nicht speichern:', e);
    }
  }

  async function deactivateGps(): Promise<void> {
    placeChosen = true;
    set({ useGps: false, gpsPosition: null });
    await saveGpsDefault(false);
    // Fresh from the backend: if GPS was active from the start, it has not been loaded yet
    try {
      setDefaultFavorite(await FavoritesService.getDefaultFavorite());
    } catch (e) {
      console.warn('Konnte Standard-Favorit nicht laden:', e);
    }
    void resetToDefault();
  }

  /** GPS sits in the place search: choosing it closes the search like a chosen place */
  function toggleGps() {
    set({ panel: null });
    if (view.useGps) void deactivateGps();
    else void activateGps();
  }

  // ---- Opening the page ----

  // Counts the starts, so that an overtaken one changes nothing anymore
  let startRun = 0;
  /** Goes up with every opening and leaving of the page */
  let visit = 0;

  /**
   * Opening the page: the last weather of the start place is there immediately, updating happens behind it.
   * The start works with the account as this device knows it and does not wait for the backend
   * (which sleeps on Render and needs up to a minute to wake up). Its response counts
   * afterwards, in case something was changed elsewhere.
   */
  async function openStart(): Promise<void> {
    const thisVisit = visit;
    // First: until this request is through, radar and warnings hold theirs back (net/backendWake)
    const account = authService.getCurrentUser();
    const stored = authService.getUser();
    const gps = !!stored?.use_gps_default && GeolocationService.isAvailable();
    const { model } = view;

    const snapshot = stored ? await loadStartSnapshot({ userId: stored.id, model, gps }) : null;
    if (thisVisit !== visit) return;
    if (snapshot && !view.data && !placeChosen) {
      if (gps) lastHere = snapshot.location;
      set({
        data: snapshot.data,
        location: snapshot.location,
        showingGps: gps,
        useGps: gps,
        defaultFavorite: snapshot.favorite,
        checkedStart: true,
      });
      if (!navigator.onLine) {
        set({ refreshError: WEATHER_NETWORK_ERROR_MESSAGE, warningsStatus: 'failed', loading: false });
        return;
      }
    }

    void loadStartPlace(gps);

    const user = await account;
    if (thisVisit !== visit || !user || placeChosen) return;
    const gpsNow = !!user.use_gps_default && GeolocationService.isAvailable();
    if (gpsNow !== gps) {
      // Switched between GPS and favorite on another device
      if (!gpsNow) set({ useGps: false });
      set({ defaultFavorite: null });
      await loadStartPlace(gpsNow);
    } else if (view.model !== model && !touchedModel && view.location) {
      await refreshWeather();
    }
  }

  function retryStart(): Promise<void> {
    return loadStartPlace(!!authService.getUser()?.use_gps_default && GeolocationService.isAvailable());
  }

  /**
   * Loads the start place: the GPS location or the default favorite. If the favorite is already
   * known from the remembered state, its weather loads immediately, and the backend only says
   * whether it still is the favorite.
   */
  async function loadStartPlace(gps: boolean): Promise<void> {
    const run = ++startRun;
    const known = gps ? null : view.defaultFavorite;
    set({ loading: true, error: null, startupFailed: false });
    try {
      if (gps && (await activateGps({ saveAsDefault: false }))) return;

      if (known) void fetchWeather(known.location, { refresh: true });
      const favorite = await FavoritesService.getDefaultFavorite();
      if (run !== startRun) return;
      if (known) {
        // Changed on this page in the meantime: the response is older
        if (view.defaultFavorite?.id !== known.id) return;
        setDefaultFavorite(favorite);
        if (favorite && !placeChosen && !samePlace(favorite.location, known.location)) await fetchWeather(favorite.location);
        return;
      }
      if (placeChosen) {
        // Already searched for a place while waiting
        set({ defaultFavorite: favorite });
        return;
      }

      setDefaultFavorite(favorite);
      if (favorite) await fetchWeather(favorite.location);
      // No more fallback: show the empty view and ask the user to choose a favorite
      else set({ data: null, location: null, showingGps: false, loading: false, panel: 'search' });
    } catch (err) {
      console.error('Fehler beim Laden des Standard-Favoriten:', err);
      // The known start place keeps loading regardless, a self-chosen one is not disturbed
      if (known || placeChosen || run !== startRun) return;
      // Network/server error: error state with "Erneut versuchen" instead of an empty place search
      const message = t`Standardort konnte nicht geladen werden`;
      set(view.data ? { refreshError: message, loading: false } : { location: null, error: message, startupFailed: true, loading: false });
    } finally {
      set({ checkedStart: true });
    }
  }

  /** Opens the page. Returns what cleans it up on leaving. */
  function start(): () => void {
    visit++;
    const listening = new AbortController();
    const { signal } = listening;

    const stopUser = currentUser.subscribe((user) => {
      const stored = user?.weather_model;
      if (touchedModel || !stored) return;
      set({ model: WEATHER_MODEL_OPTIONS.some((option) => option.id === stored) ? stored : 'best_match' });
    });
    void openStart();
    void loadFavorites();

    // Refreshes the displayed place on its own, not in the background
    const interval = setInterval(() => {
      if (!document.hidden) void refreshCurrent();
    }, AUTO_REFRESH_MS);
    document.addEventListener('visibilitychange', onResume, { signal });
    window.addEventListener('pageshow', (event) => event.persisted && onResume(), { signal });
    window.addEventListener('online', onOnline, { signal });

    return () => {
      visit++;
      startRun++;
      activeRequestId = ++requestCounter;
      activeController?.abort();
      clearInterval(interval);
      clearTimeout(rememberTimer);
      listening.abort();
      stopUser();
    };
  }

  return {
    getView: () => view,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    start,
    selectLocation,
    openPage,
    returnToHome,
    refreshCurrent,
    refreshByGesture,
    retryStart,
    activateGps,
    toggleGps,
    selectModel,
    saveFavorite,
    favoritesChanged,
    loadFavorites,
    openSearch: () => set({ panel: 'search' }),
    toggleSearch: () => set({ panel: view.panel === 'search' ? null : 'search' }),
    openSettings: () => set({ panel: 'settings' }),
    closePanels: () => set({ panel: null }),
  };
}
