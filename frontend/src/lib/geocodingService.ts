// --- Mapbox Geocoding (street-level search) ---

interface MapboxFeature {
  id: string;
  type: string;
  properties: {
    mapbox_id: string;
    name: string;
    full_address?: string;
    place_formatted?: string;
    feature_type: string;
    coordinates?: { longitude: number; latitude: number };
  };
  geometry: {
    type: string;
    coordinates: [number, number];
  };
}

interface MapboxGeocodingResponse {
  type: string;
  features: MapboxFeature[];
}

// --- Open-Meteo Geocoding (city-level, used by Weather module) ---

import { t } from '@lingui/core/macro';
import { language } from './i18n/language';

export interface Location {
  id: number;
  name: string;
  latitude: number;
  longitude: number;
  elevation: number;
  feature_code: string;
  country_code: string;
  admin1?: string;
  admin2?: string;
  admin3?: string;
  admin4?: string;
  timezone: string;
  population?: number;
  postcodes?: string[];
  country: string;
  admin1_name?: string;
  admin2_name?: string;
  admin3_name?: string;
  admin4_name?: string;
}

export interface GeocodingResponse {
  results?: Location[];
  generationtime_ms: number;
}

export class GeocodingService {
  private static readonly BASE_URL = 'https://geocoding-api.open-meteo.com/v1/search';

  /**
   * Searches for places by name
   * @param query Search term (city name, postal code, etc.)
   * @param count Maximum number of results (default: 10)
   * @param inLanguage Language of the results (default: the one of the app)
   * @returns Promise with the places found
   */
  static async searchLocations(
    query: string, 
    count: number = 10, 
    inLanguage: string = language
  ): Promise<Location[]> {
    if (!query.trim()) {
      return [];
    }

    try {
      const params = new URLSearchParams({
        name: query.trim(),
        count: count.toString(),
        language: inLanguage,
        format: 'json'
      });

      const response = await fetch(`${this.BASE_URL}?${params}`);
      
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }

      const data: GeocodingResponse = await response.json();
      
      return data.results || [];
    } catch (error) {
      console.error('Fehler beim Suchen von Orten:', error);
      throw new Error(t`Ortssuche fehlgeschlagen. Bitte versuchen Sie es erneut.`);
    }
  }

  /**
   * Formats a place for display
   * @param location The place to format
   * @returns Formatted string
   */
  static formatLocationName(location: Location): string {
    const parts = [location.name];
    
    if (location.admin1_name && location.admin1_name !== location.name) {
      parts.push(location.admin1_name);
    }
    
    if (location.country && location.country !== location.admin1_name) {
      parts.push(location.country);
    }

    return parts.join(', ');
  }

  /**
   * Formats a place with regional information (Bundesland/State/County)
   * @param location The place to format
   * @returns Formatted string with regional info
   */
  static formatLocationWithRegion(location: Location): string {
    const parts = [location.name];
    
    // Add regional information (Bundesland, State, County, etc.)
    const regionalInfo = this.getRegionalInfo(location);
    if (regionalInfo) {
      parts.push(regionalInfo);
    }
    
    if (location.country) {
      parts.push(location.country);
    }

    return parts.join(', ');
  }

  /**
   * Returns the regional information (Bundesland, State, County, etc.)
   * @param location The place
   * @returns Regional information or null
   */
  static getRegionalInfo(location: Location): string | null {

    // For Germany: admin1_name is the federal state
    if (location.country_code === 'DE') {
      return location.admin1_name || location.admin1 || null;
    }
    
    // For the USA: admin1_name is the state
    if (location.country_code === 'US') {
      return location.admin1_name || location.admin1 || null;
    }
    
    // For Great Britain: try several admin levels
    if (location.country_code === 'GB' || location.country_code === 'UK') {
      // For London it is often admin1_name (England) or admin2_name (Greater London)
      return location.admin2_name || location.admin1_name || location.admin2 || location.admin1 || null;
    }
    
    // For Canada: admin1_name is the province
    if (location.country_code === 'CA') {
      return location.admin1_name || location.admin1 || null;
    }
    
    // For Australia: admin1_name is the state
    if (location.country_code === 'AU') {
      return location.admin1_name || location.admin1 || null;
    }
    
    // For France: admin2_name is the département
    if (location.country_code === 'FR') {
      return location.admin2_name || location.admin1_name || location.admin2 || location.admin1 || null;
    }
    
    // For Italy: admin2_name is the province
    if (location.country_code === 'IT') {
      return location.admin2_name || location.admin1_name || location.admin2 || location.admin1 || null;
    }
    
    // For Spain: admin2_name is the province
    if (location.country_code === 'ES') {
      return location.admin2_name || location.admin1_name || location.admin2 || location.admin1 || null;
    }
    
    // For other countries: try admin1_name as a fallback
    if (location.admin1_name && location.admin1_name !== location.name) {
      return location.admin1_name;
    }
    
    if (location.admin1 && location.admin1 !== location.name) {
      return location.admin1;
    }
    
    return null;
  }

  /**
   * Returns the name of the regional unit (e.g. "Bundesland", "Bundesstaat", "Grafschaft")
   * @param location The place
   * @returns Name of the regional unit
   */
  static getRegionalUnitName(location: Location): string {
    switch (location.country_code) {
      case 'DE': return t`Bundesland`;
      case 'US': return t`Bundesstaat`;
      case 'GB':
      case 'UK': return t`Grafschaft`;
      case 'CA': return t`Provinz`;
      case 'AU': return t`Bundesstaat`;
      case 'FR': return t`Département`;
      case 'IT': return t`Provinz`;
      case 'ES': return t`Provinz`;
      case 'AT': return t`Bundesland`;
      case 'CH': return t`Kanton`;
      case 'NL': return t`Provinz`;
      case 'BE': return t`Provinz`;
      default: return t`Region`;
    }
  }

  /**
   * Returns a short description of the place
   * @param location The place
   * @returns Short description
   */
  static getLocationDescription(location: Location): string {
    const parts = [];
    
    if (location.admin2_name) {
      parts.push(location.admin2_name);
    }
    
    if (location.admin1_name && location.admin1_name !== location.admin2_name) {
      parts.push(location.admin1_name);
    }
    
    if (location.country) {
      parts.push(location.country);
    }

    return parts.join(', ') || location.country || '';
  }

  /**
   * Calculates the distance between two coordinates in kilometers
   * @param lat1 Latitude 1
   * @param lon1 Longitude 1
   * @param lat2 Latitude 2
   * @param lon2 Longitude 2
   * @returns Distance in kilometers
   */
  static calculateDistance(lat1: number, lon1: number, lat2: number, lon2: number): number {
    const R = 6371; // Earth radius in km
    const dLat = this.toRad(lat2 - lat1);
    const dLon = this.toRad(lon2 - lon1);
    const a = 
      Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos(this.toRad(lat1)) * Math.cos(this.toRad(lat2)) * 
      Math.sin(dLon / 2) * Math.sin(dLon / 2);
    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    return R * c;
  }

  private static toRad(degrees: number): number {
    return degrees * (Math.PI / 180);
  }

  /**
   * Reverse geocoding: determines place information from coordinates
   * Uses the Open-Meteo geocoding API with a nearest-match search
   * @param latitude Latitude
   * @param longitude Longitude
   * @returns Promise with the nearest place found, or null
   */
  static async reverseGeocode(
    latitude: number,
    longitude: number
  ): Promise<Location | null> {
    try {
      // Open-Meteo has no real reverse geocoding API,
      // so we search for the nearest place via a coordinate string
      // Alternative: Nominatim for better reverse geocoding results
      const response = await fetch(
        `https://nominatim.openstreetmap.org/reverse?lat=${latitude}&lon=${longitude}&format=json&addressdetails=1&accept-language=${language}`
      );

      if (!response.ok) {
        console.warn('Reverse geocoding failed:', response.status);
        return null;
      }

      const data = await response.json();

      if (!data || data.error) {
        return null;
      }

      // Map Nominatim response to our Location interface
      const address = data.address || {};
      const location: Location = {
        id: parseInt(data.place_id) || Date.now(),
        name: address.city || address.town || address.village || address.municipality || address.hamlet || data.name || t`Unbekannt`,
        latitude: parseFloat(data.lat),
        longitude: parseFloat(data.lon),
        elevation: 0, // Nominatim doesn't provide elevation
        feature_code: data.type || 'PPLA',
        country_code: address.country_code?.toUpperCase() || '',
        admin1: address.state || '',
        admin2: address.county || '',
        admin3: address.suburb || '',
        admin4: address.neighbourhood || '',
        timezone: 'Europe/Berlin', // Default, overwritten later by the weather API
        population: undefined,
        postcodes: address.postcode ? [address.postcode] : undefined,
        country: address.country || '',
        admin1_name: address.state || '',
        admin2_name: address.county || '',
        admin3_name: address.suburb || '',
        admin4_name: address.neighbourhood || '',
      };

      return location;
    } catch (error) {
      console.error('Fehler beim Reverse Geocoding:', error);
      return null;
    }
  }

  /**
   * Creates a Location object from GPS coordinates
   * Tries reverse geocoding but falls back to a coordinate-based object
   * @param latitude Latitude
   * @param longitude Longitude
   * @returns Location object
   */
  static async createLocationFromCoordinates(
    latitude: number,
    longitude: number
  ): Promise<Location> {
    // Try reverse geocoding
    const reverseResult = await this.reverseGeocode(latitude, longitude);

    if (reverseResult) {
      return reverseResult;
    }

    // Fallback: create a minimal Location object
    return {
      id: Date.now(),
      name: `${latitude.toFixed(4)}, ${longitude.toFixed(4)}`,
      latitude,
      longitude,
      elevation: 0,
      feature_code: 'GPS',
      country_code: '',
      timezone: 'Europe/Berlin',
      country: '',
    };
  }
}
