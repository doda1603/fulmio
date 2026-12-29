import { language } from './lib/i18n/language';
import { SOURCE_LANGUAGE } from './lib/i18n/languages';
import { loadTexts } from './lib/i18n/loadTexts';
// Before the components, so that their own styles win over the general ones
import './styles/global.css';

// Nothing with a text in it may be imported up there: texts are made when their file is imported,
// and until loadTexts() is done there is no language to make them in. The rest of the app waits
// behind import(), the build tells the browser to fetch it meanwhile (preloadApp in vite.config.ts).
document.documentElement.lang = language;
if (language !== SOURCE_LANGUAGE) document.querySelector('link[rel=manifest]')?.setAttribute('href', `/manifest.${language}.webmanifest`);
await loadTexts('app');

// Before the first page is drawn, it may already want to share or keep the screen on
if (import.meta.env.MODE === 'app') await (await import('./lib/native/start')).startNative();

(await import('./app')).openApp();
