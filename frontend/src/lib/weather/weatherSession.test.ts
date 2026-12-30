import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { FavoriteLocation } from '../favoritesService';
import type { Location } from '../geocodingService';
import { writable } from '../store';
import type { WeatherData } from '../weatherService';

/** Response that the test gives itself */
function held<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((done, fail) => ((resolve = done), (reject = fail)));
  return { promise, resolve, reject };
}

const place = (name: string, latitude: number): Location => ({ name, latitude, longitude: 8 }) as Location;
const favorite = (id: string, location: Location) => ({ id, location, addedAt: new Date() }) as FavoriteLocation;
const forecast = (location: Location, extra: Partial<WeatherData> = {}) =>
  ({ location: { ...location, timezone: 'Europe/Berlin' }, current: {}, fetchedAt: Date.now(), ...extra }) as WeatherData;

const home = favorite('a', place('Freiburg', 48));
const other = favorite('b', place('Bergen', 60));

const m = vi.hoisted(() => ({
  nameOf: vi.fn(),
  user: { id: 'u1', use_gps_default: false, weather_model: 'icon_seamless' } as Record<string, unknown> | null,
  fetchWeather: vi.fn(),
  airQuality: vi.fn(),
  favorites: vi.fn(),
  defaultFavorite: vi.fn(),
  position: vi.fn(),
  radar: vi.fn(),
  warnings: vi.fn(),
  snapshot: vi.fn(),
  save: vi.fn(),
  drop: vi.fn(),
  toastError: vi.fn(),
  updateModel: vi.fn(),
}));

vi.mock('../authService', () => ({
  currentUser: writable(m.user),
  authService: { getUser: () => m.user, getCurrentUser: async () => m.user, updateWeatherModel: m.updateModel, updateUseGpsDefault: vi.fn(async () => m.user) },
}));
vi.mock('../weatherService', () => ({
  WEATHER_NETWORK_ERROR_MESSAGE: 'Keine Verbindung',
  toWeatherErrorMessage: (e: Error) => e.message,
  WeatherService: { fetchWeatherForLocation: m.fetchWeather, fetchAirQuality: m.airQuality },
}));
vi.mock('../favoritesService', () => ({
  FavoritesService: {
    getFavorites: m.favorites,
    getDefaultFavorite: m.defaultFavorite,
    setDefaultFavorite: vi.fn(async () => {}),
    sortFavorites: (list: unknown[]) => list,
    isFavorite: vi.fn(async () => true),
  },
}));
vi.mock('../geolocationService', () => ({ GeolocationService: { isAvailable: () => true, getCurrentPosition: m.position } }));
vi.mock('./herePlace', () => ({
  hereAt: (latitude: number, longitude: number, last?: Location | null) => (last ? { ...last, latitude, longitude } : { name: 'Mein Standort', latitude, longitude, country: '' }),
  nameOf: m.nameOf,
  withPlace: (data: WeatherData, place: Location) => ({ ...data, location: { ...data.location, name: place.name, country: place.country } }),
}));
vi.mock('../ui/toast', () => ({ toast: { error: m.toastError } }));
vi.mock('./radarNowcast', () => ({ withRadarNowcast: m.radar }));
vi.mock('./officialWarnings', () => ({ fetchWarningsForPlace: m.warnings }));
vi.mock('./sunshine', () => ({ fetchSunshine: async () => null, applySunshine: (d: unknown) => d }));
vi.mock('./mergeOfficialHazards', () => ({ applyOfficialHazards: (data: object, warnings: unknown[]) => ({ ...data, hazards: warnings }) }));
vi.mock('./startSnapshot', () => ({ loadStartSnapshot: m.snapshot, saveStartSnapshot: m.save, dropStartSnapshot: m.drop }));

const { canReturnHome, createWeatherSession, currentPageIndex, locationPages } = await import('./weatherSession');

const settled = () => new Promise((resolve) => setTimeout(resolve, 0));

function open() {
  const session = createWeatherSession();
  const stop = session.start();
  return { ...session, stop, view: session.getView };
}

beforeEach(() => {
  vi.clearAllMocks();
  m.user = { id: 'u1', use_gps_default: false, weather_model: 'icon_seamless' };
  m.fetchWeather.mockImplementation(async (location: Location) => forecast(location));
  m.airQuality.mockResolvedValue(null);
  m.favorites.mockResolvedValue([home, other]);
  m.defaultFavorite.mockResolvedValue(home);
  m.radar.mockImplementation(async (data: WeatherData) => data);
  m.warnings.mockResolvedValue([]);
  m.nameOf.mockImplementation(async (place: Location) => ({ ...place, name: 'Hier', country: 'Österreich' }));
  m.snapshot.mockResolvedValue(null);
  m.updateModel.mockResolvedValue(undefined);
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('start', () => {
  it('loads the default favorite with the model of the account', async () => {
    const s = open();
    expect(s.view()).toMatchObject({ loading: true, model: 'icon_seamless', data: null });
    await settled();
    expect(s.view()).toMatchObject({ loading: false, location: home.location, warningsStatus: 'ok', isFavorite: true, checkedStart: true });
    expect(m.fetchWeather).toHaveBeenCalledWith(home.location, expect.objectContaining({ model: 'icon_seamless' }));
    s.stop();
  });

  it('shows what the device remembers at once and refreshes behind it', async () => {
    const answer = held<WeatherData>();
    m.snapshot.mockResolvedValue({ data: forecast(home.location, { fetchedAt: 1 }), location: home.location, favorite: home, gps: false });
    m.fetchWeather.mockReturnValue(answer.promise);
    const s = open();
    await settled();
    expect(s.view()).toMatchObject({ data: { fetchedAt: 1 }, loading: true, checkedStart: true });
    answer.resolve(forecast(home.location, { fetchedAt: 2 }));
    await settled();
    expect(s.view()).toMatchObject({ data: { fetchedAt: 2 }, loading: false });
    s.stop();
  });

  it('asks for a place if there is none', async () => {
    m.defaultFavorite.mockResolvedValue(null);
    const s = open();
    await settled();
    expect(s.view()).toMatchObject({ data: null, loading: false, panel: 'search', checkedStart: true });
    s.stop();
  });

  it('offers to try again when the server does not answer', async () => {
    m.defaultFavorite.mockRejectedValueOnce(new Error('weg'));
    const s = open();
    await settled();
    expect(s.view()).toMatchObject({ error: 'Standardort konnte nicht geladen werden', startupFailed: true, loading: false });
    await s.refreshByGesture();
    expect(s.view()).toMatchObject({ error: null, startupFailed: false, location: home.location });
    s.stop();
  });

  it('leaves a place alone that was chosen meanwhile', async () => {
    const answer = held<FavoriteLocation>();
    m.defaultFavorite.mockReturnValue(answer.promise);
    const s = open();
    s.selectLocation(other.location);
    await settled();
    answer.resolve(home);
    await settled();
    expect(s.view()).toMatchObject({ location: other.location, defaultFavorite: home });
    s.stop();
  });

  it('changes nothing any more once the page is left', async () => {
    const answer = held<WeatherData>();
    m.fetchWeather.mockReturnValue(answer.promise);
    const s = open();
    await settled();
    s.stop();
    answer.resolve(forecast(home.location));
    await settled();
    expect(s.view().data).toBeNull();
  });
});

describe('loading', () => {
  it('drops a late answer for a place that was left', async () => {
    const s = open();
    await settled();
    const slow = held<WeatherData>();
    m.fetchWeather.mockReturnValueOnce(slow.promise);
    s.selectLocation(other.location);
    s.selectLocation(home.location);
    await settled();
    slow.resolve(forecast(other.location));
    await settled();
    expect(s.view().location).toBe(home.location);
    expect(s.view().data?.location.name).toBe('Freiburg');
    s.stop();
  });

  it('keeps radar and warnings of the same place until the new ones are there', async () => {
    m.radar.mockImplementation(async (data: WeatherData) => ({ ...data, nowcastSteps: [{}] }));
    m.warnings.mockResolvedValue([{ id: 'w', scope: 'local' }]);
    const s = open();
    await settled();
    const radar = held<WeatherData>();
    m.radar.mockReturnValue(radar.promise);
    m.warnings.mockReturnValue(held().promise);
    await s.refreshCurrent();
    expect(s.view().data).toMatchObject({ nowcastSteps: [{}], hazards: [{ id: 'w' }] });
    expect(s.view().warnings).toHaveLength(1);
    s.stop();
  });

  it('says in the head that a refresh failed, and in a message that a new place did', async () => {
    const s = open();
    await settled();
    m.fetchWeather.mockRejectedValueOnce(new Error('Keine Verbindung'));
    await s.refreshCurrent();
    expect(s.view()).toMatchObject({ refreshError: 'Keine Verbindung', error: null, location: home.location, loading: false });

    m.fetchWeather.mockRejectedValueOnce(new Error('Keine Verbindung'));
    s.selectLocation(other.location);
    await settled();
    expect(m.toastError).toHaveBeenCalledWith('Wetter für Bergen konnte nicht geladen werden');
    expect(s.view().location).toBe(home.location);
    s.stop();
  });

  it('loads anew with another model and does not let the account set it back', async () => {
    const s = open();
    await settled();
    await s.selectModel('gfs_seamless');
    expect(m.fetchWeather).toHaveBeenLastCalledWith(home.location, expect.objectContaining({ model: 'gfs_seamless', force: true }));
    expect(m.updateModel).toHaveBeenCalledWith('gfs_seamless');
    expect(s.view().model).toBe('gfs_seamless');
    s.stop();
  });
});

describe('GPS', () => {
  it('shows the measured place and remembers it as the start', async () => {
    m.position.mockResolvedValue({ latitude: 50, longitude: 9 });
    const s = open();
    await settled();
    await s.activateGps();
    expect(s.view()).toMatchObject({ useGps: true, showingGps: true, gpsLoading: false, location: { name: 'Hier', latitude: 50 } });
    expect(locationPages(s.view())[0]).toEqual({ kind: 'gps' });
    expect(currentPageIndex(s.view())).toBe(0);
    s.stop();
  });

  it('does not wait for the name of the place, only the warnings do', async () => {
    const name = held<Location | null>();
    m.nameOf.mockReturnValue(name.promise);
    m.position.mockResolvedValue({ latitude: 47, longitude: 11 });
    const s = open();
    await settled();
    m.warnings.mockClear();
    await s.activateGps();
    await settled();
    expect(s.view()).toMatchObject({ loading: false, showingGps: true, location: { name: 'Mein Standort', latitude: 47 }, data: { location: { latitude: 47 } }, warningsStatus: 'loading' });
    expect(m.warnings).not.toHaveBeenCalled();

    name.resolve({ ...s.view().location!, name: 'Innsbruck', country: 'Österreich' });
    await settled();
    expect(s.view()).toMatchObject({ location: { name: 'Innsbruck', latitude: 47 }, data: { location: { name: 'Innsbruck', country: 'Österreich' } }, warningsStatus: 'ok', isFavorite: true });
    expect(m.warnings.mock.calls[0][0]).toMatchObject({ name: 'Innsbruck', country: 'Österreich', latitude: 47 });
    s.stop();
  });

  it('stays without a name when nobody knows one', async () => {
    m.nameOf.mockResolvedValue(null);
    m.position.mockResolvedValue({ latitude: 55, longitude: 4 });
    const s = open();
    await settled();
    await s.activateGps();
    await settled();
    expect(s.view()).toMatchObject({ location: { name: 'Mein Standort' }, warningsStatus: 'ok' });
    s.stop();
  });

  it('forgets a name that arrives after somebody has moved on', async () => {
    const name = held<Location | null>();
    m.nameOf.mockReturnValue(name.promise);
    m.position.mockResolvedValue({ latitude: 47, longitude: 11 });
    const s = open();
    await settled();
    await s.activateGps();
    s.selectLocation(other.location);
    await settled();
    name.resolve({ ...home.location, name: 'Innsbruck' });
    await settled();
    expect(s.view()).toMatchObject({ location: other.location, data: { location: { name: other.location.name } } });
    s.stop();
  });

  it('keeps the name while refreshing', async () => {
    m.position.mockResolvedValue({ latitude: 50, longitude: 9 });
    const s = open();
    await settled();
    await s.activateGps();
    await settled();
    m.nameOf.mockResolvedValue(null);
    await s.refreshCurrent({ newGpsFix: true });
    expect(s.view().location).toMatchObject({ name: 'Hier' });
    s.stop();
  });

  it('does not take over a place chosen while it was measuring', async () => {
    const position = held<{ latitude: number; longitude: number }>();
    m.position.mockReturnValue(position.promise);
    const s = open();
    await settled();
    const measuring = s.activateGps();
    s.selectLocation(other.location);
    position.resolve({ latitude: 50, longitude: 9 });
    await measuring;
    await settled();
    expect(s.view()).toMatchObject({ location: other.location, useGps: false, gpsLoading: false });
    s.stop();
  });

  it('keeps the place and says so when it is not allowed', async () => {
    m.position.mockRejectedValue(new Error('Standort nicht erlaubt'));
    const s = open();
    await settled();
    expect(await s.activateGps()).toBe(false);
    expect(m.toastError).toHaveBeenCalledWith('Standort nicht erlaubt');
    expect(s.view()).toMatchObject({ useGps: false, location: home.location });
    s.stop();
  });
});

describe('paging', () => {
  it('goes through the favorites in their order', async () => {
    const s = open();
    await settled();
    const pages = locationPages(s.view());
    expect(pages).toHaveLength(2);
    expect(currentPageIndex(s.view())).toBe(0);
    expect(canReturnHome(s.view())).toBe(false);
    s.openPage(pages[1]);
    await settled();
    expect(currentPageIndex(s.view())).toBe(1);
    expect(canReturnHome(s.view())).toBe(true);
    await s.returnToHome();
    expect(currentPageIndex(s.view())).toBe(0);
    s.stop();
  });
});
