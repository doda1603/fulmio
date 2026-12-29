import type { CallPerson } from './call';
import type { PictureKind } from './pictures';

/** One picture on the stage. Whoever has no camera on still gets a place, with their face in it. */
export interface Tile {
	key: string;
	kind: PictureKind;
	person: CallPerson;
	stream: MediaStream | null;
}

export const RATIO = 16 / 9;

export const showsPictures = (people: readonly CallPerson[]) => people.some((p) => p.views.camera || p.views.screen);

/** Screens first. The own one is missing: a picture of itself in itself helps nobody. */
export function tilesOf(people: readonly CallPerson[]): Tile[] {
	const tile = (person: CallPerson, kind: PictureKind): Tile => ({ key: `${person.id} ${kind}`, kind, person, stream: person.views[kind] });
	return [...people.filter((p) => !p.me && p.views.screen).map((p) => tile(p, 'screen')), ...people.map((p) => tile(p, 'camera'))];
}

/** What stands large, next to it the others small. `choice` is a tile, or `all` for no large one as long as that screen is shared. */
export function mainTile(tiles: readonly Tile[], choice: string | null): Tile | undefined {
	const screen = tiles.find((t) => t.kind === 'screen');
	return tiles.find((t) => t.key === choice) ?? (choice === allOf(tiles) ? undefined : screen);
}

export const allOf = (tiles: readonly Tile[]) => `all ${tiles.find((t) => t.kind === 'screen')?.key ?? ''}`;

/** Width at which so many tiles just fit into the space, as large as possible. */
export function tileWidth(count: number, width: number, height: number, gap: number): number {
	let best = 0;
	for (let columns = 1; columns <= count; columns++) {
		const rows = Math.ceil(count / columns);
		const byWidth = (width - gap * (columns - 1)) / columns;
		const byHeight = ((height - gap * (rows - 1)) / rows) * RATIO;
		best = Math.max(best, Math.min(byWidth, byHeight));
	}
	return Math.max(0, Math.floor(best));
}
