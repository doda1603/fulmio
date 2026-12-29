const EDGE_PX = 8;

/** Beside the point where there is room, never beyond the edge of the window. */
export function placeMenu(at: { x: number; y: number }, width: number, height: number, room: { width: number; height: number }): { left: number; top: number; origin: string } {
	const toLeft = at.x + width > room.width - EDGE_PX;
	const up = at.y + height > room.height - EDGE_PX && at.y - height > EDGE_PX;
	const most = (free: number) => Math.max(EDGE_PX, free - EDGE_PX);
	return {
		left: Math.min(Math.max(EDGE_PX, toLeft ? at.x - width : at.x), most(room.width - width)),
		top: Math.min(up ? at.y - height : at.y, most(room.height - height)),
		origin: `${up ? 'bottom' : 'top'} ${toLeft ? 'right' : 'left'}`
	};
}
