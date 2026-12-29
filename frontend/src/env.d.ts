/// <reference types="vite/client" />

/** Texts of a language, compiled by @lingui/vite-plugin */
declare module '*.po' {
	import type { Messages } from '@lingui/core';
	export const messages: Messages;
}

/** Stamp of this build, see vite.config.ts */
declare const __BUILD__: string;

interface ImportMetaEnv {
	/** Another server for the apps in mobile/, to test against. Only `vite build --mode app` reads it. */
	readonly VITE_APP_API?: string;
	/** API of an installation of one's own, for example https://api.example.org/api. Empty: see lib/config.ts */
	readonly VITE_API_URL?: string;
	/** Repository of this installation, shown on /lizenzen */
	readonly VITE_SOURCE_URL?: string;
	/** Key for the map tiles of CARTO below the rain radar */
	readonly VITE_CARTO_KEY?: string;
}
