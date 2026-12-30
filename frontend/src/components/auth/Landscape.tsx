import { useEffect, useRef, useState } from 'react';
import { digitWidth } from '$lib/weather/world/digits';
import { BANFF } from '$lib/weather/world/banff';
import { toCss } from '$lib/weather/world/palette';
import { WorldStage } from '$lib/weather/world/stage';
import { WorldStill } from '../weather/world/WorldStill';
import { LandscapePainter, MORNING, PALETTE, TEMPERATURE, type Room } from './landscapePainter';

interface Props {
	room: Room;
	/** On show. Otherwise the picture stands still. */
	active: boolean;
}

/** Morning in Banff behind the scene of the weather, as on the weather page itself. Loaded on demand. */
export function Landscape({ room, active }: Props) {
	const frame = useRef<HTMLDivElement>(null);
	const painter = useRef<LandscapePainter | null>(null);
	const [failed, setFailed] = useState(false);

	useEffect(() => {
		// The canvas comes and goes with the painter: the same one cannot be drawn on a second time
		const canvas = document.createElement('canvas');
		canvas.className = 'block w-full';
		frame.current!.append(canvas);
		const created = new LandscapePainter(canvas, () => {
			canvas.remove();
			setFailed(true);
		});
		painter.current = created;
		return () => {
			painter.current = null;
			created.destroy();
			canvas.remove();
		};
	}, []);

	useEffect(() => painter.current?.show(room, active), [room, active]);

	return (
		<div ref={frame} className="absolute inset-0 overflow-hidden" style={{ background: toCss(PALETTE.deep[0]) }}>
			{failed && <Still room={room} />}
		</div>
	);
}

/** Without WebGL: the same landscape as a drawing */
function Still({ room }: { room: Room }) {
	const [stage] = useState(() => new WorldStage());
	useEffect(() => stage.update(room), [stage, room]);
	return <WorldStill palette={PALETTE} moment={MORNING} terrain={BANFF} stage={stage} text={TEMPERATURE} widest={digitWidth(TEMPERATURE)} />;
}
