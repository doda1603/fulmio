// Tests see the German texts, straight from the code (vite.config.ts, setupFiles)
import { i18n } from '@lingui/core';

// Without it everything starts in English. A few tests run without a browser and have no storage.
if (typeof window !== 'undefined') localStorage.setItem('language', 'de');

i18n.loadAndActivate({ locale: 'de', messages: {} });
