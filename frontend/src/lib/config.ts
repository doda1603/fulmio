/**
 * Configuration for different environments
 */
import { inApp, WEB_ORIGIN } from './native/shell';

const PRODUCTION_API = 'https://superapp-backend-2zm5.onrender.com/api';

/** Where the page itself is served. The API has to allow each of them as well (CORS_ORIGINS in the backend). */
const PRODUCTION_HOSTS = [new URL(WEB_ORIGIN).hostname, 'www.fulmio.de', 'fulmio.de'];

export interface AppConfig {
  apiBaseUrl: string;
  environment: 'development' | 'production';
  cartoApiKey: string;
}

/**
 * Determines the configuration based on the current environment
 */
export function getConfig(): AppConfig {
  // Background of the radar map. Comes from the environment, see .env.example. Without it every tile says "API KEY REQUIRED".
  const CARTO_API_KEY = import.meta.env.VITE_CARTO_KEY ?? '';

  // The apps live under "localhost" but always mean the real server. It can be swapped at build time for testing.
  if (inApp) {
    return { apiBaseUrl: import.meta.env.VITE_APP_API || import.meta.env.VITE_API_URL || PRODUCTION_API, environment: 'production', cartoApiKey: CARTO_API_KEY };
  }

  if (typeof window === 'undefined') {
    // Server-side rendering fallback
    return {
      apiBaseUrl: 'http://localhost:8089/api',
      environment: 'development',
      cartoApiKey: CARTO_API_KEY,
    };
  }

  const hostname = window.location.hostname;
  const protocol = window.location.protocol;

  // Somebody runs a server of their own
  if (import.meta.env.VITE_API_URL) {
    return { apiBaseUrl: import.meta.env.VITE_API_URL, environment: 'production', cartoApiKey: CARTO_API_KEY };
  }

  // Production on Render.com
  if (PRODUCTION_HOSTS.includes(hostname)) {
    return {
      apiBaseUrl: PRODUCTION_API,
      environment: 'production',
      cartoApiKey: CARTO_API_KEY,
    };
  }

  // Development (localhost)
  if (hostname === 'localhost' || hostname === '127.0.0.1') {
    return {
      apiBaseUrl: 'http://localhost:8089/api',
      environment: 'development',
      cartoApiKey: CARTO_API_KEY,
    };
  }

  // Fallback for unknown environments
  return {
    apiBaseUrl: `${protocol}//${hostname}:8089/api`,
    environment: 'development',
    cartoApiKey: CARTO_API_KEY,
  };
}

// Export of the current configuration
export const config = getConfig();
