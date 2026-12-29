// What the two bar charts of the Verbrauchstracker have in common.
import type { Dispatch, SetStateAction } from 'react';
import { labelAnchor, tickLabel } from './chart';

/** Horizontal line across the plot with its value left of the axis. */
export function GridLine({ y, width, value }: { y: number; width: number; value: number }) {
	return (
		<>
			<line x1="0" x2={width} y1={y} y2={y} className="stroke-gray-200 dark:stroke-gray-800" strokeWidth="1" />
			<text x="-6" y={y} dy="0.32em" textAnchor="end" className="fill-gray-400 text-[10px] tabular-nums dark:fill-gray-500">
				{tickLabel(value)}
			</text>
		</>
	);
}

/** Label of a bar below the plot, hanging inward at the edges. */
export function BarLabel({ center, width, y, text }: { center: number; width: number; y: number; text: string }) {
	const anchor = labelAnchor(center, width);
	return (
		<text x={anchor === 'start' ? 0 : anchor === 'end' ? width : center} y={y} textAnchor={anchor} className="fill-gray-400 text-[10px] dark:fill-gray-500">
			{text}
		</text>
	);
}

interface HitAreaProps {
	index: number;
	x: number | undefined;
	width: number;
	height: number;
	label: string;
	setActive: Dispatch<SetStateAction<number | null>>;
}

/** Full-height target of one bar: hover with the mouse, tap to toggle, focus with the keyboard. */
export function HitArea({ index, x, width, height, label, setActive }: HitAreaProps) {
	return (
		<rect
			x={x}
			y="0"
			width={width}
			height={height}
			fill="transparent"
			role="button"
			tabIndex={0}
			aria-label={label}
			onPointerEnter={(e) => e.pointerType === 'mouse' && setActive(index)}
			onPointerLeave={(e) => e.pointerType === 'mouse' && setActive(null)}
			onPointerDown={(e) => e.pointerType !== 'mouse' && setActive((active) => (active === index ? null : index))}
			onFocus={() => setActive(index)}
			onBlur={() => setActive(null)}
			className="cursor-pointer outline-none"
		/>
	);
}
