import { createContext, use } from 'react';

/**
 * The weather page is a world of its own that is always dark (class `dark` on the page frame), even when
 * the app is light. Components that read their theme in JavaScript therefore ask here.
 */
export const DarkSurface = createContext(false);

export const useDarkSurface = (): boolean => use(DarkSurface);
