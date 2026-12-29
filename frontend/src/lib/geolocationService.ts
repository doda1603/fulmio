import { t } from '@lingui/core/macro';

export interface GeoPosition {
  latitude: number;
  longitude: number;
  accuracy: number;
  timestamp: number;
}

export interface CachedPosition extends GeoPosition {
  cachedAt: number;
}

const CACHE_KEY = 'gps_position_cache';
const CACHE_TTL_MS = 15 * 60 * 1000; // 15 minutes

export class GeolocationService {
  private static positionFromGeolocation(pos: GeolocationPosition): GeoPosition {
    return {
      latitude: pos.coords.latitude,
      longitude: pos.coords.longitude,
      accuracy: pos.coords.accuracy,
      timestamp: pos.timestamp,
    };
  }

  /**
   * Check if Geolocation API is available
   */
  static isAvailable(): boolean {
    return 'geolocation' in navigator;
  }

  /**
   * Get cached position from localStorage
   */
  private static getCachedPosition(): CachedPosition | null {
    try {
      const cached = localStorage.getItem(CACHE_KEY);
      if (!cached) return null;

      const position: CachedPosition = JSON.parse(cached);
      const age = Date.now() - position.cachedAt;

      if (age > CACHE_TTL_MS) {
        localStorage.removeItem(CACHE_KEY);
        return null;
      }

      return position;
    } catch {
      return null;
    }
  }

  /**
   * Save position to localStorage cache
   */
  private static setCachedPosition(position: GeoPosition): void {
    try {
      const cached: CachedPosition = {
        ...position,
        cachedAt: Date.now(),
      };
      localStorage.setItem(CACHE_KEY, JSON.stringify(cached));
    } catch {
      // localStorage might be full or disabled
    }
  }

  /**
   * Get current position - uses cache if valid, otherwise fetches fresh
   * @param options.forceRefresh - Skip cache and get fresh position
   * @param options.highAccuracy - Use high accuracy mode (slower, more battery)
   * @param options.timeout - Timeout in milliseconds (default: 10000, 25000 when highAccuracy)
   * @param options.maximumAge - Accept fixes up to this old (ms); overrides forceRefresh default
   */
  static async getCurrentPosition(options?: {
    forceRefresh?: boolean;
    highAccuracy?: boolean;
    timeout?: number;
    maximumAge?: number;
  }): Promise<GeoPosition> {
    if (!this.isAvailable()) {
      throw new Error(t`Geolocation ist in diesem Browser nicht verfügbar`);
    }

    // Check cache first (unless force refresh)
    if (!options?.forceRefresh) {
      const cached = this.getCachedPosition();
      if (cached) {
        return cached;
      }
    }

    return new Promise((resolve, reject) => {
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          const position = this.positionFromGeolocation(pos);
          this.setCachedPosition(position);
          resolve(position);
        },
        (error) => {
          reject(this.mapGeolocationError(error));
        },
        {
          enableHighAccuracy: options?.highAccuracy ?? false,
          timeout:
            options?.timeout ??
            (options?.highAccuracy ? 25_000 : 10_000),
          maximumAge:
            options?.maximumAge ??
            (options?.forceRefresh ? 0 : CACHE_TTL_MS),
        }
      );
    });
  }

  /**
   * Check if cache is still valid
   */
  static isCacheValid(): boolean {
    const cached = this.getCachedPosition();
    return cached !== null;
  }

  /**
   * Get cache age in milliseconds (or null if no cache)
   */
  static getCacheAge(): number | null {
    const cached = this.getCachedPosition();
    if (!cached) return null;
    return Date.now() - cached.cachedAt;
  }

  /**
   * Clear the position cache
   */
  static clearCache(): void {
    localStorage.removeItem(CACHE_KEY);
  }

  private static mapGeolocationError(error: GeolocationPositionError): Error {
    switch (error.code) {
      case error.PERMISSION_DENIED:
        return new Error(t`Standortzugriff wurde verweigert. Bitte erlauben Sie den Zugriff in den Browser-Einstellungen.`);
      case error.POSITION_UNAVAILABLE:
        return new Error(t`Standort konnte nicht ermittelt werden. Bitte prüfen Sie Ihre GPS-Einstellungen.`);
      case error.TIMEOUT:
        return new Error(t`Standortabfrage hat zu lange gedauert. Bitte versuchen Sie es erneut.`);
      default:
        return new Error(t`Unbekannter Fehler bei der Standortermittlung.`);
    }
  }
}
