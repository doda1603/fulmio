// Tests see the German texts, straight from the code (vite.config.ts, setupFiles)
import { i18n } from '@lingui/core';

// The browser of the tests is an English one
Object.defineProperty(navigator, 'languages', { get: () => ['de-DE', 'de'], configurable: true });

i18n.loadAndActivate({ locale: 'de', messages: {} });
