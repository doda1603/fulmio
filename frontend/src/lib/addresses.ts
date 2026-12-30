/**
 * Where Fulmio lives. An app that is installed keeps the addresses it was built with, for years on some
 * phones, so the apps only name ones that belong to us and can point to another server any day. A build
 * for a server of one's own replaces the API with VITE_API_URL.
 *
 * No imports: vite.config.ts and the service worker read this file as well.
 */

/** The API for the page on the web. It loads its files anew all the time, so it may name the server directly. */
export const API_ORIGIN = 'https://superapp-backend-2zm5.onrender.com';

/** The same API for the apps. Never change it once a version is in a store. */
export const APP_API_ORIGIN = 'https://api.fulmio.de';

/** The page on the web, for links from the apps to others */
export const WEB_ORIGIN = 'https://www.fulmio.de';
