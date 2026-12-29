import { Stand } from '$lib/financePlan/stand';

/**
 * Inputs of the getting-started flow (Welcome.tsx) as text, as typed, and the step shown. Welcome empties it on
 * leaving, or another account in the same tab would see the previous one's details.
 */
export const einstieg = new Stand<{ schritt: number; roh: Record<string, string>; fehler: string }>(() => ({ schritt: 0, roh: {}, fehler: '' }));
