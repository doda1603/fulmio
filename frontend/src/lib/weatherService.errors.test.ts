import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  isNetworkError,
  toWeatherErrorMessage,
  WEATHER_NETWORK_ERROR_MESSAGE,
} from './weatherService';

vi.mock('./authService', () => ({ authService: {} }));

describe('isNetworkError', () => {
  afterEach(() => vi.restoreAllMocks());

  it('erkennt Fetch-Fehler der Browser', () => {
    expect(isNetworkError(new TypeError('Failed to fetch'))).toBe(true);
    expect(isNetworkError(new TypeError('NetworkError when attempting to fetch resource.'))).toBe(true);
    expect(isNetworkError(new TypeError('Load failed'))).toBe(true);
  });

  it('wertet Programmfehler nicht als Netzwerkfehler', () => {
    expect(isNetworkError(new TypeError("Cannot read properties of null (reading 'time')"))).toBe(false);
  });

  it('wertet alles als Netzwerkfehler, wenn der Browser offline ist', () => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    expect(isNetworkError(new Error('irgendwas'))).toBe(true);
  });
});

describe('toWeatherErrorMessage', () => {
  it('vereinheitlicht Netzwerkfehler', () => {
    expect(toWeatherErrorMessage(new TypeError('Failed to fetch'))).toBe(WEATHER_NETWORK_ERROR_MESSAGE);
  });

  it('zeigt eigene Meldungen unverändert', () => {
    expect(toWeatherErrorMessage(new Error('Keine Wetterdaten erhalten'))).toBe('Keine Wetterdaten erhalten');
  });

  it('ersetzt Programmfehler durch eine allgemeine Meldung', () => {
    expect(toWeatherErrorMessage(new TypeError("Cannot read properties of null (reading 'time')"))).toBe(
      'Wetterdaten konnten nicht geladen werden',
    );
  });
});
