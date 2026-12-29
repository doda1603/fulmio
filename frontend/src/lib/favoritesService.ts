import { t } from '@lingui/core/macro';
import type { Location } from './geocodingService';
import { config } from './config';
import { authService } from './authService';
import { forgetInFlight, shareInFlight } from './inFlight';

const FAVORITES_REQUEST = 'favorites';
/**
 * The loaded list stays valid this long. Every weather request checks whether the place is a favorite, and
 * used to reload the whole list for that, even right after the page start and on every change of place.
 */
const FAVORITES_MEMORY_MS = 10_000;
let favoritesMemory: { at: number; list: FavoriteLocation[] } | null = null;
/** Counts changes: a response that was sent off before a change is not remembered */
let favoritesVersion = 0;

/** After a change: the next request for the list asks the server. */
function forgetFavorites(): void {
  favoritesVersion += 1;
  favoritesMemory = null;
  forgetInFlight(FAVORITES_REQUEST);
}

const copyFavorites = (list: FavoriteLocation[]): FavoriteLocation[] =>
  list.map((favorite) => ({ ...favorite, location: { ...favorite.location } }));

export interface FavoriteLocation {
  id: string;
  location: Location;
  addedAt: Date;
  nickname?: string;
  isDefault?: boolean; // Default favorite with a star
}

export type SortOption = 
  | 'newest'     // Newest first
  | 'oldest'     // Oldest first
  | 'name-asc'   // Name A-Z
  | 'name-desc'  // Name Z-A
  | 'nickname'   // By nickname, then name
  | 'country'    // Grouped by country
  | 'manual';    // Manual order

export interface SortSettings {
  option: SortOption;
  manualOrder?: string[]; // IDs in the desired order
}

export class FavoritesService {
  private static readonly API_BASE_URL = config.apiBaseUrl;
  private static readonly SORT_SETTINGS_KEY = 'weather-favorites-sort';

  /**
   * Loads all favorites from the backend. Concurrent calls share one request, and the
   * list stays remembered for ten seconds. Every caller gets its own objects: sorting or
   * changing them in one place does not affect the others.
   */
  static async getFavorites(): Promise<FavoriteLocation[]> {
    if (favoritesMemory && Date.now() - favoritesMemory.at < FAVORITES_MEMORY_MS) {
      return copyFavorites(favoritesMemory.list);
    }
    const version = favoritesVersion;
    const list = await shareInFlight(FAVORITES_REQUEST, () => this.loadFavorites());
    if (!list) return [];
    if (version === favoritesVersion) favoritesMemory = { at: Date.now(), list };
    return copyFavorites(list);
  }

  /** null on errors, so a failure is not remembered as an empty list */
  private static async loadFavorites(): Promise<FavoriteLocation[] | null> {
    try {
      const response = await fetch(`${this.API_BASE_URL}/favorites`, {
        headers: authService.getAuthHeaders()
      });
      
      if (response.ok) {
        const data = await response.json();
        // Support multiple possible backend shapes: array or { favorites: [] }
        const list: any[] = Array.isArray(data)
          ? data
          : Array.isArray(data?.favorites)
            ? data.favorites
            : [];
        return list.map((fav: any) => ({
          id: fav.id,
          location: {
            id: 0,
            name: fav.name,
            latitude: fav.latitude,
            longitude: fav.longitude,
            elevation: fav.elevation,
            feature_code: fav.feature_code || '',
            country_code: fav.country_code || '',
            admin1: fav.admin1,
            admin2: fav.admin2,
            admin3: fav.admin3,
            admin4: fav.admin4,
            timezone: fav.timezone,
            population: fav.population,
            postcodes: fav.postcodes,
            country: fav.country || '',
            admin1_name: fav.admin1_name,
            admin2_name: fav.admin2_name,
            admin3_name: fav.admin3_name,
            admin4_name: fav.admin4_name
          },
          addedAt: new Date(fav.created_at),
          nickname: fav.nickname,
          isDefault: fav.is_default
        }));
      } else {
        console.error('Backend Fehler:', response.status);
        return null;
      }
    } catch (error) {
      console.error('Fehler beim Laden der Favoriten:', error);
      return null;
    }
  }

  /**
   * Adds a place to the favorites
   */
  static async addFavorite(location: Location, nickname?: string): Promise<FavoriteLocation> {
    try {
      const response = await fetch(`${this.API_BASE_URL}/favorites`, {
        method: 'POST',
        headers: authService.getAuthHeaders(),
        body: JSON.stringify({ location, nickname }),
      });
      // The next request for the list should see the change
      forgetFavorites();

      if (response.ok) {
        const backendFav = await response.json();
        const created: FavoriteLocation = {
          id: backendFav.id,
          location: {
            id: 0,
            name: backendFav.name,
            latitude: backendFav.latitude,
            longitude: backendFav.longitude,
            elevation: backendFav.elevation,
            feature_code: backendFav.feature_code || '',
            country_code: backendFav.country_code || '',
            admin1: backendFav.admin1,
            admin2: backendFav.admin2,
            admin3: backendFav.admin3,
            admin4: backendFav.admin4,
            timezone: backendFav.timezone,
            population: backendFav.population,
            postcodes: backendFav.postcodes,
            country: backendFav.country || '',
            admin1_name: backendFav.admin1_name,
            admin2_name: backendFav.admin2_name,
            admin3_name: backendFav.admin3_name,
            admin4_name: backendFav.admin4_name
          },
          addedAt: new Date(backendFav.created_at),
          nickname: backendFav.nickname,
          isDefault: backendFav.is_default
        };
        // Auto-set as default if no default exists yet
        try {
          const currentDefault = await this.getDefaultFavorite();
          if (!currentDefault) {
            await this.setDefaultFavorite(created.id);
            created.isDefault = true;
          }
        } catch (e) {
          console.warn('Konnte Standard-Favorit nicht automatisch setzen:', e);
        }
        return created;
      } else {
        const errorData = await response.json();
        throw new Error(errorData.error || t`Fehler beim Hinzufügen`);
      }
    } catch (error) {
      console.error('Fehler beim Hinzufügen:', error);
      throw error;
    }
  }

  /**
   * Removes a favorite
   */
  static async removeFavorite(favoriteId: string): Promise<void> {
    try {
      const response = await fetch(`${this.API_BASE_URL}/favorites/${favoriteId}`, {
        method: 'DELETE',
        headers: authService.getAuthHeaders()
      });
      // The next request for the list should see the change
      forgetFavorites();

      if (!response.ok) {
        const errorData = await response.json();
        throw new Error(errorData.error || t`Fehler beim Löschen`);
      }
    } catch (error) {
      console.error('Fehler beim Löschen:', error);
      throw error;
    }
  }

  /**
   * Sets a favorite as the default favorite
   */
  static async setDefaultFavorite(favoriteId: string): Promise<void> {
    try {
      const response = await fetch(`${this.API_BASE_URL}/favorites/${favoriteId}/default`, {
        method: 'PUT',
        headers: authService.getAuthHeaders()
      });
      // The next request for the list should see the change
      forgetFavorites();

      if (!response.ok) {
        let errorMessage = t`Fehler beim Setzen des Standard-Favoriten`;
        try {
          const errorData = await response.json();
          errorMessage = errorData.error || errorMessage;
        } catch (jsonError) {
          // If the response is not JSON, use the HTTP status
          errorMessage = `HTTP ${response.status}: ${response.statusText}`;
        }
        throw new Error(errorMessage);
      }
    } catch (error) {
      console.error('Fehler beim Setzen des Standard-Favoriten:', error);
      throw error;
    }
  }

  /**
   * Loads the default favorite
   */
  static async getDefaultFavorite(): Promise<FavoriteLocation | null> {
    try {
      const response = await fetch(`${this.API_BASE_URL}/favorites/default`, {
        headers: authService.getAuthHeaders()
      });

      if (response.ok) {
        const backendFav = await response.json();
        if (!backendFav || backendFav.id == null) {
          return null; // Empty response: no default favorite
        }
        return {
          id: backendFav.id,
          location: {
            id: 0,
            name: backendFav.name,
            latitude: backendFav.latitude,
            longitude: backendFav.longitude,
            elevation: backendFav.elevation,
            feature_code: backendFav.feature_code || '',
            country_code: backendFav.country_code || '',
            admin1: backendFav.admin1,
            admin2: backendFav.admin2,
            admin3: backendFav.admin3,
            admin4: backendFav.admin4,
            timezone: backendFav.timezone,
            population: backendFav.population,
            postcodes: backendFav.postcodes,
            country: backendFav.country || '',
            admin1_name: backendFav.admin1_name,
            admin2_name: backendFav.admin2_name,
            admin3_name: backendFav.admin3_name,
            admin4_name: backendFav.admin4_name
          },
          addedAt: new Date(backendFav.created_at),
          nickname: backendFav.nickname,
          isDefault: backendFav.is_default
        };
      } else if (response.status === 404) {
        return null; // No default favorite found
      } else {
        let errorMessage = `HTTP ${response.status}`;
        try {
          const errorData = await response.json();
          errorMessage = errorData.error || errorMessage;
        } catch {
          // Response is not JSON
        }
        throw new Error(errorMessage);
      }
    } catch (error) {
      // Only "no favorite" results in null; network and server errors go to the caller
      console.error('Fehler beim Laden des Standard-Favoriten:', error);
      throw error;
    }
  }

  /**
   * Updates a favorite
   */
  static async updateFavorite(favoriteId: string, updates: { nickname?: string }): Promise<void> {
    try {
      const response = await fetch(`${this.API_BASE_URL}/favorites/${favoriteId}`, {
        method: 'PUT',
        headers: authService.getAuthHeaders(),
        body: JSON.stringify(updates),
      });
      // The next request for the list should see the change
      forgetFavorites();

      if (!response.ok) {
        const errorData = await response.json();
        throw new Error(errorData.error || t`Fehler beim Aktualisieren`);
      }
    } catch (error) {
      console.error('Fehler beim Aktualisieren:', error);
      throw error;
    }
  }

  /**
   * Checks whether a place is already among the favorites
   */
  static async isFavorite(location: Location): Promise<boolean> {
    const favorites = await this.getFavorites();
    return favorites.some(fav => 
      Math.abs(fav.location.latitude - location.latitude) < 0.0001 && 
      Math.abs(fav.location.longitude - location.longitude) < 0.0001
    );
  }

  /**
   * Formats a favorite for display
   */
  static formatFavoriteDisplay(favorite: FavoriteLocation): string {
    if (favorite.nickname) {
      return favorite.nickname;
    }
    return favorite.location.name;
  }

  /**
   * Loads the sort settings
   */
  static getSortSettings(): SortSettings {
    // Local first
    try {
      const stored = localStorage.getItem(this.SORT_SETTINGS_KEY);
      if (stored) {
        return JSON.parse(stored);
      }
    } catch (error) {
      console.error('Fehler beim Laden der Sortier-Einstellungen:', error);
    }
    // Default to manual
    const fallback: SortSettings = { option: 'manual' };
    // Fire-and-forget fetch from backend to hydrate local cache
    (async () => {
      try {
        const resp = await fetch(`${this.API_BASE_URL}/favorites/settings`, {
          headers: authService.getAuthHeaders()
        });
        if (resp.ok) {
          const data = await resp.json();
          const manualOrder: string[] | undefined = Array.isArray(data?.manual_order) ? data.manual_order : undefined;
          const option = (data?.sort_option as SortOption) || 'manual';
          const toStore: SortSettings = { option, manualOrder };
          localStorage.setItem(this.SORT_SETTINGS_KEY, JSON.stringify(toStore));
        }
      } catch (e) {
        // ignore network errors, keep fallback/local
      }
    })();
    return fallback;
  }

  /**
   * Loads sort settings, preferably from the server, and updates the local cache.
   * Waits for the server response, on error falls back to localStorage or the default.
   */
  static async getSortSettingsAsync(): Promise<SortSettings> {
    try {
      const resp = await fetch(`${this.API_BASE_URL}/favorites/settings`, {
        headers: authService.getAuthHeaders()
      });
      if (resp.ok) {
        const data = await resp.json();
        const manualOrder: string[] | undefined = Array.isArray(data?.manual_order) ? data.manual_order : undefined;
        const option = (data?.sort_option as SortOption) || 'manual';
        const settings: SortSettings = { option, manualOrder };
        try {
          localStorage.setItem(this.SORT_SETTINGS_KEY, JSON.stringify(settings));
        } catch {
          // ignore localStorage failures
        }
        return settings;
      }
    } catch {
      // ignore fetch errors
    }
    // Fallback: localStorage, then default
    try {
      const stored = localStorage.getItem(this.SORT_SETTINGS_KEY);
      if (stored) {
        return JSON.parse(stored);
      }
    } catch {
      // ignore JSON errors
    }
    return { option: 'manual' };
  }

  /**
   * Saves the sort settings
   */
  static saveSortSettings(settings: SortSettings): void {
    try {
      localStorage.setItem(this.SORT_SETTINGS_KEY, JSON.stringify(settings));
    } catch (error) {
      console.error('Fehler beim Speichern der Sortier-Einstellungen (local):', error);
    }
    // Fire-and-forget persist to backend
    (async () => {
      try {
        await fetch(`${this.API_BASE_URL}/favorites/settings`, {
          method: 'PUT',
          headers: authService.getAuthHeaders(),
          body: JSON.stringify({
            sort_option: settings.option,
            manual_order: settings.manualOrder ?? undefined,
          }),
        });
      } catch (e) {
        // ignore network errors
      }
    })();
  }

  /**
   * Sorts favorites based on the settings
   */
  static sortFavorites(favorites: FavoriteLocation[], sortOption?: SortOption): FavoriteLocation[] {
    const settings = sortOption ? { option: sortOption } : this.getSortSettings();
    const sorted = [...favorites];

    switch (settings.option) {
      case 'newest':
        return sorted.sort((a, b) => b.addedAt.getTime() - a.addedAt.getTime());
      
      case 'oldest':
        return sorted.sort((a, b) => a.addedAt.getTime() - b.addedAt.getTime());
      
      case 'name-asc':
        return sorted.sort((a, b) => {
          const nameA = this.getDisplayName(a).toLowerCase();
          const nameB = this.getDisplayName(b).toLowerCase();
          return nameA.localeCompare(nameB, 'de');
        });
      
      case 'name-desc':
        return sorted.sort((a, b) => {
          const nameA = this.getDisplayName(a).toLowerCase();
          const nameB = this.getDisplayName(b).toLowerCase();
          return nameB.localeCompare(nameA, 'de');
        });
      
      case 'nickname':
        return sorted.sort((a, b) => {
          // Favorites with a nickname first, then alphabetically
          const hasNicknameA = !!a.nickname;
          const hasNicknameB = !!b.nickname;
          
          if (hasNicknameA && !hasNicknameB) return -1;
          if (!hasNicknameA && hasNicknameB) return 1;
          
          const nameA = this.getDisplayName(a).toLowerCase();
          const nameB = this.getDisplayName(b).toLowerCase();
          return nameA.localeCompare(nameB, 'de');
        });
      
      case 'country':
        return sorted.sort((a, b) => {
          const countryA = a.location.country || '';
          const countryB = b.location.country || '';
          
          // First by country, then by name
          const countryCompare = countryA.localeCompare(countryB, 'de');
          if (countryCompare !== 0) return countryCompare;
          
          const nameA = this.getDisplayName(a).toLowerCase();
          const nameB = this.getDisplayName(b).toLowerCase();
          return nameA.localeCompare(nameB, 'de');
        });
      
      case 'manual':
        if (settings.manualOrder) {
          return this.sortByManualOrder(sorted, settings.manualOrder);
        }
        // Fallback to newest if no manual order is set
        return sorted.sort((a, b) => b.addedAt.getTime() - a.addedAt.getTime());
      
      default:
        return sorted.sort((a, b) => b.addedAt.getTime() - a.addedAt.getTime());
    }
  }

  /**
   * Sorts by manual order
   */
  private static sortByManualOrder(favorites: FavoriteLocation[], order: string[]): FavoriteLocation[] {
    const orderMap = new Map(order.map((id, index) => [id, index]));
    
    return favorites.sort((a, b) => {
      const indexA = orderMap.get(a.id) ?? Number.MAX_SAFE_INTEGER;
      const indexB = orderMap.get(b.id) ?? Number.MAX_SAFE_INTEGER;
      
      if (indexA === Number.MAX_SAFE_INTEGER && indexB === Number.MAX_SAFE_INTEGER) {
        // Neither is in the manual order -> sort by date
        return b.addedAt.getTime() - a.addedAt.getTime();
      }
      
      return indexA - indexB;
    });
  }

  /**
   * Updates the manual order
   */
  static updateManualOrder(favoriteIds: string[]): void {
    const settings = this.getSortSettings();
    settings.option = 'manual';
    settings.manualOrder = favoriteIds;
    this.saveSortSettings(settings);
  }

  /**
   * Helper function to get the display name
   */
  private static getDisplayName(favorite: FavoriteLocation): string {
    return this.formatFavoriteDisplay(favorite);
  }

  /**
   * Returns the available sort options
   */
  static getSortOptions(): Array<{ value: SortOption; label: string; icon: string }> {
    return [
      { value: 'newest', label: t`Neueste zuerst`, icon: '🕒' },
      { value: 'oldest', label: t`Älteste zuerst`, icon: '📅' },
      { value: 'name-asc', label: t`Name A-Z`, icon: '🔤' },
      { value: 'name-desc', label: t`Name Z-A`, icon: '🔤' },
      { value: 'nickname', label: t`Nach Nickname`, icon: '⭐' },
      { value: 'country', label: t`Nach Land`, icon: '🌍' },
      { value: 'manual', label: t`Manuelle Reihenfolge`, icon: '✋' }
    ];
  }
}
