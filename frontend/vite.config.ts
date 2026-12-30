import { rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { lingui } from '@lingui/vite-plugin';
import babel from '@rolldown/plugin-babel';
import tailwindcss from '@tailwindcss/vite';
import react, { reactCompilerPreset } from '@vitejs/plugin-react';
import { VitePWA, type ManifestOptions } from 'vite-plugin-pwa';
import type { Plugin } from 'vite';
import { loadEnv } from 'vite';
import { defineConfig } from 'vitest/config';
import { APP_API_ORIGIN } from './src/lib/addresses.ts';
import { contentSecurityPolicy } from './src/lib/security/csp.ts';

// Page and service worker carry the same stamp, see lib/pwa/appUpdate.ts. The page has it in
// its HTML: in the code it would rename a third of all files with every build.
const build = String(Date.now());

const folder = (path: string) => fileURLToPath(new URL(path, import.meta.url));

// Components and hooks of our own (`useList.ts`)
const reactFiles = /(\.tsx|\/use[A-Z]\w*\.ts)$/;

/** For the apps in mobile/: the pictures iOS shows while a page from the home screen starts lie in their own package. */
function withoutSplash(): Plugin {
	let dist = '';
	return {
		name: 'without-splash',
		configResolved: ({ build }) => void (dist = build.outDir),
		transformIndexHtml: (html) => html.replace(/\s*<!-- iOS splash screens.*?-->/, '').replace(/\s*<link rel="apple-touch-startup-image"[^>]*>/g, ''),
		closeBundle: () => rm(resolve(folder('.'), dist, 'splash'), { recursive: true, force: true })
	};
}

/**
 * Only in the build: the dev server puts scripts into the page. Right behind the charset, which has to
 * stand in the first 1024 bytes, and before everything that loads something.
 */
function withPolicy(api?: string): Plugin {
	const charset = '<meta charset="utf-8" />';
	return {
		name: 'content-security-policy',
		apply: 'build',
		transformIndexHtml(html) {
			if (!html.includes(charset)) throw new Error('index.html: no charset to put the policy behind');
			return html.replace(charset, `${charset}\n\t\t<meta http-equiv="Content-Security-Policy" content="${contentSecurityPolicy(api)}" />`);
		}
	};
}

/**
 * main.tsx loads the texts first and only then the app (src/app.tsx), one after the other. With this the
 * browser fetches the app's files meanwhile, it only does not run them yet.
 */
function preloadApp(): Plugin {
	return {
		name: 'preload-app',
		apply: 'build',
		transformIndexHtml: {
			order: 'post',
			handler(_, { bundle = {} }) {
				const chunks = Object.values(bundle).filter((file) => file.type === 'chunk');
				const app = chunks.find((chunk) => chunk.facadeModuleId?.endsWith('/src/app.tsx'));
				if (!app) throw new Error('index.html: src/app.tsx is not a chunk of its own');
				const needed = new Set<string>();
				const add = (name: string) => {
					if (needed.has(name)) return;
					needed.add(name);
					chunks.find((chunk) => chunk.fileName === name)?.imports.forEach(add);
				};
				add(app.fileName);
				// What main.tsx itself imports is in the page already
				chunks.find((chunk) => chunk.isEntry && chunk.facadeModuleId?.endsWith('/index.html'))?.imports.forEach((name) => needed.delete(name));
				return [...needed].map((name) => ({ tag: 'link', attrs: { rel: 'modulepreload', crossorigin: true, href: `/${name}` }, injectTo: 'head' }));
			}
		}
	};
}

/** Which server the page is built for, from the environment or frontend/.env. Without one it is ours, see lib/config.ts. */
function apiOf(mode: string): string | undefined {
	const env = loadEnv(mode, folder('.'), 'VITE_');
	if (mode === 'app') return env.VITE_APP_API || env.VITE_API_URL || APP_API_ORIGIN;
	return env.VITE_API_URL || undefined;
}

/** What a device stores when somebody installs the app */
const MANIFEST: Partial<ManifestOptions> = {
	name: 'Fulmio - Wetter & Mehr',
	short_name: 'Fulmio',
	description: 'Eine moderne Progressive Web App mit Wetter-Informationen und weiteren nützlichen Features',
	start_url: '/',
	scope: '/',
	handle_links: 'preferred',
	launch_handler: { client_mode: 'navigate-existing' },
	display: 'standalone',
	// Tablets may run in landscape; the layout adapts
	orientation: 'any',
	// Ground of the splash images and the loading screen
	background_color: '#070a1c',
	theme_color: '#1e293b',
	categories: ['weather', 'productivity', 'utilities'],
	lang: 'de',
	// Android only replaces the icon of an installed app if something changes here,
	// hence the version string (scripts/build-app-icon.mjs)
	icons: [
		{ src: '/icon-192.png?v=2', sizes: '192x192', type: 'image/png', purpose: 'any' },
		{ src: '/icon-512.png?v=2', sizes: '512x512', type: 'image/png', purpose: 'any' },
		{ src: '/icon-maskable-192.png?v=2', sizes: '192x192', type: 'image/png', purpose: 'maskable' },
		{ src: '/icon-maskable-512.png?v=2', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
		{ src: '/icon-mono-512.png?v=2', sizes: '512x512', type: 'image/png', purpose: 'monochrome' }
	]
};

/** The same in the other languages, main.tsx points to it. Same start_url, so it stays the same app. */
const MANIFEST_IN = {
	en: { name: 'Fulmio - Weather & More', description: 'A modern Progressive Web App with weather information and other useful features' }
};
const manifestPerLanguage = {
	name: 'manifest-per-language',
	generateBundle(this: { emitFile: (file: { type: 'asset'; fileName: string; source: string }) => string }) {
		for (const [lang, texts] of Object.entries(MANIFEST_IN)) {
			this.emitFile({ type: 'asset', fileName: `manifest.${lang}.webmanifest`, source: JSON.stringify({ ...MANIFEST, ...texts, lang }) });
		}
	}
};

export default defineConfig(({ mode }) => ({
	resolve: {
		alias: { $lib: folder('./src/lib'), $components: folder('./src/components') }
	},
	define: {
		// For the service worker
		__BUILD__: JSON.stringify(build)
	},
	build: {
		outDir: 'dist',
		// The backend lets browsers keep everything below this path for a year (cmd/main.go)
		assetsDir: '_app/immutable',
		// Every package in the build with its license, linked on /lizenzen
		license: { fileName: 'licenses.txt' }
	},
	server: {
		proxy: { '/api': { target: 'http://localhost:8089', changeOrigin: true } }
	},
	plugins: [
		{ name: 'build-stamp', transformIndexHtml: () => [{ tag: 'meta', attrs: { name: 'build', content: build }, injectTo: 'head' }] },
		withPolicy(apiOf(mode)),
		preloadApp(),
		tailwindcss(),
		// Texts: turns t`…` and <Trans> into calls and .po files into code, see lingui.config.ts. Before
		// the React Compiler, which would take the macros for ordinary functions.
		lingui({ macroTransform: true, failOnCompileError: true }),
		react(),
		// React Compiler: memoizes by itself, so no useMemo, useCallback or memo by hand.
		babel({ include: reactFiles, presets: [reactCompilerPreset()] }),
		// The apps in mobile/ bring their files along, a service worker does not run there on iOS
		...(mode === 'app' ? [] : [manifestPerLanguage]),
		mode === 'app' ? withoutSplash() : VitePWA({
			strategies: 'injectManifest',
			srcDir: 'src',
			filename: 'service-worker.ts',
			// main.tsx registers it itself, under the address installed apps already know
			injectRegister: false,
			injectManifest: {
				// App shell, JS/CSS chunks, self-hosted fonts, icons and weather icons. The iOS splash
				// screens stay out (2+ MB, fetched by iOS itself at install time).
				globPatterns: ['**/*.{js,css,html,svg}', 'fonts/*.woff2', 'icon-192.png', 'icon-512.png', 'badge-96.png', 'apple-touch-icon.png'],
				maximumFileSizeToCacheInBytes: 4 * 1024 * 1024
			},
			manifest: MANIFEST
		})
	],
	test: {
		globals: true,
		environment: 'jsdom',
		setupFiles: './src/lib/i18n/testTexts.ts'
	}
}));
