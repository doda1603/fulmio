// What the start page shows of Fulmio before anybody signs in: one scene per module, and a sky that
// moves on with them. Without UI, the scenes are drawn in components/auth/.
import type { SelectableModuleKey } from './moduleCatalog';

/** In this order. Each scene has its time of day, so from one to the next the sun always moves on. */
const HOURS = {
	crew: 18.25,
	weather: 7.4,
	shopping_list: 12.5,
	finance_plan: 22
} as const satisfies Partial<Record<SelectableModuleKey, number>>;

export type ShowScene = keyof typeof HOURS;
const SCENES = Object.keys(HOURS) as ShowScene[];

/** With an invite only what it grants: nobody is told about the rest */
export const scenesFor = (invited: readonly string[] | null): ShowScene[] => (invited ? SCENES.filter((scene) => invited.includes(scene)) : SCENES);

/** The time whose sky stands behind a scene */
export function sceneTime(scene: ShowScene, today: Date): Date {
	const time = new Date(today);
	time.setHours(0, HOURS[scene] * 60, 0, 0);
	return time;
}

/** The neighbour to the right (1) or left (-1), around the ends */
export const besides = (scenes: readonly ShowScene[], scene: ShowScene, step: 1 | -1): ShowScene =>
	scenes[(scenes.indexOf(scene) + step + scenes.length) % scenes.length];

export interface ShowState {
	at: ShowScene;
	/** Moves on by itself: once through all scenes, until somebody touches it */
	touring: boolean;
}

/** The time of a scene is up. Back at the first one the tour is over. */
export function tourOn(scenes: readonly ShowScene[], { at }: ShowState): ShowState {
	const next = besides(scenes, at, 1);
	return { at: next, touring: next !== scenes[0] };
}
