import { useEffect, useEffectEvent, useId, useLayoutEffect, useRef, useState, type ComponentProps, type KeyboardEvent, type PointerEvent, type ReactNode, type RefObject } from 'react';
import { MON_KURZ, monthShort, yearOf } from '$lib/financePlan/format';
import { tipp, tippWeg } from './tipp';
import { useUi } from './ui';
import { zielVon } from './zeiger';

/* What all charts need: box, width, reading values with pointer and arrow keys, axes */

/** Box of a chart, reachable by keyboard: otherwise the values could only be read with mouse or finger */
export function Diagramm({ label, className = 'chart', ...rest }: { label: string } & Omit<ComponentProps<'div'>, 'aria-label' | 'role'>) {
	// eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex
	return <div className={className} tabIndex={0} role="img" aria-label={label} {...rest} />;
}

/** Inner width of a box in whole pixels, 0 until it is on the page. Small changes do not count */
export function useBreite(ref: RefObject<HTMLElement | null>, mindestens = 0): number {
	const [breite, setBreite] = useState(0);
	useLayoutEffect(() => {
		const el = ref.current!;
		const messen = () => setBreite((alt) => (Math.abs(el.clientWidth - alt) < 2 ? alt : Math.floor(el.clientWidth)));
		messen();
		let timer: ReturnType<typeof setTimeout>;
		const beobachter = new ResizeObserver(() => {
			clearTimeout(timer);
			timer = setTimeout(messen, 90);
		});
		beobachter.observe(el);
		return () => {
			clearTimeout(timer);
			beobachter.disconnect();
		};
	}, [ref]);
	return breite && Math.max(mindestens, breite);
}

/** Where the tooltip sits when there is no pointer (arrow keys): measured in the box */
export interface Ablesung {
	inhalt: ReactNode;
	x: number;
	y: number;
}

/**
 * Reading a chart: the mouse shows on hover. The finger shows on tap and on sideways swipe,
 * the info stays after letting go until someone taps or scrolls elsewhere. Arrow keys step through the
 * points, the first press to the left starts from the end.
 *
 * `kasten` belongs on `<Diagramm>`, `flaeche` on the transparent rectangle inside it. `k` is the point shown.
 */
export function useAblesen({ kasten, n, index, lesen }: {
	kasten: RefObject<HTMLDivElement | null>;
	/** Number of points */
	n: number;
	/** Point at a position, `x` and `y` measured in the box. Without it, the chart calls `zeige` itself */
	index?: (x: number, y: number) => number;
	lesen: (k: number) => Ablesung;
}) {
	const [k, setK] = useState<number | null>(null);
	/** The arrow keys continue where something was last shown */
	const letzter = useRef(-1), id = useId();

	function zeige(neu: number, clientX?: number, clientY?: number) {
		if (neu < 0 || neu >= n) return;
		const box = kasten.current!.getBoundingClientRect(), { inhalt, x, y } = lesen(neu);
		letzter.current = neu;
		setK(neu);
		tipp.update({ inhalt, x: clientX ?? box.left + x, y: clientY ?? box.top + y, von: id });
	}
	function weg() {
		setK(null);
		tippWeg(id);
	}
	const verbergen = useEffectEvent(weg);
	const offen = k !== null;
	useEffect(() => {
		if (!offen) return;
		const scrollen = () => verbergen();
		const woanders = (ev: globalThis.PointerEvent) => {
			if (!zielVon(ev)?.closest('.chart')) verbergen();
		};
		window.addEventListener('scroll', scrollen, { passive: true });
		document.addEventListener('pointerdown', woanders, true);
		return () => {
			window.removeEventListener('scroll', scrollen);
			document.removeEventListener('pointerdown', woanders, true);
			// A chart that disappears takes its tooltip with it
			tippWeg(id);
		};
	}, [offen, id]);
	// If the plan changes, the reading is no longer right
	const { App } = useUi();
	const [fuer, setFuer] = useState(App);
	if (fuer !== App) {
		setFuer(App);
		setK(null);
	}
	useLayoutEffect(() => void (letzter.current = -1), [App]);

	const anStelle = (ev: PointerEvent) => {
		if (!index) return;
		const box = kasten.current!.getBoundingClientRect();
		zeige(index(ev.clientX - box.left, ev.clientY - box.top), ev.clientX, ev.clientY);
	};
	return {
		k,
		zeige,
		weg,
		kasten: {
			ref: kasten,
			onBlur: weg,
			onKeyDown(ev: KeyboardEvent) {
				const jetzt = letzter.current;
				if (ev.key === 'Escape') weg();
				else if (ev.key === 'ArrowRight') zeige(Math.min(n - 1, jetzt + 1));
				else if (ev.key === 'ArrowLeft') zeige(Math.max(0, jetzt < 0 ? n - 1 : jetzt - 1));
				else return;
				if (ev.key !== 'Escape') ev.preventDefault();
			},
		},
		flaeche: {
			onPointerDown: anStelle,
			onPointerMove(ev: PointerEvent) {
				if (ev.pointerType === 'mouse' || ev.buttons) anStelle(ev);
			},
			onPointerLeave(ev: PointerEvent) {
				if (ev.pointerType === 'mouse') weg();
			},
		},
	};
}

/**
 * Animates in only on its first appearance on this page, not on every tab change. `was` names what animates in,
 * along with everything after whose change it should animate in again (such as the partner in the comparison).
 */
const gezeigt = new WeakMap<object, Set<string>>();
export function useErstmals(was: string): boolean {
	const { tun } = useUi();
	const [erstes, setErstes] = useState(() => ({ was, neu: !gezeigt.get(tun)?.has(was) }));
	if (erstes.was !== was) setErstes({ was, neu: !gezeigt.get(tun)?.has(was) });
	useEffect(() => {
		gezeigt.set(tun, (gezeigt.get(tun) ?? new Set()).add(was));
	}, [tun, was]);
	return erstes.neu;
}

/** Bar from the zero line y0 to the value y1, only the free end rounded */
export function roundedBar(x: number, w: number, y0: number, y1: number, radius: number): string {
	const h = Math.abs(y1 - y0);
	if (h < 0.5) return '';
	const r = Math.min(radius, w / 2, h);
	if (y1 < y0) return `M${x},${y0}V${y1 + r}Q${x},${y1} ${x + r},${y1}H${x + w - r}Q${x + w},${y1} ${x + w},${y1 + r}V${y0}Z`;
	return `M${x},${y0}V${y1 - r}Q${x},${y1} ${x + r},${y1}H${x + w - r}Q${x + w},${y1} ${x + w},${y1 - r}V${y0}Z`;
}

/** Years (and quarters for short periods) below a time axis, without labels overlapping */
export function ZeitAchse({ start, n, x, y, links, rechts }: { start: number; n: number; x: (mi: number) => number; y: number; links: number; rechts: number }) {
	const jahre = n / 12, schritt = jahre <= 8 ? 1 : jahre <= 16 ? 2 : jahre <= 45 ? 5 : 10;
	const da: { x: number; w: number; text: string; klasse: string }[] = [];
	const setze = (stelle: number, text: string, klasse: string) => {
		const w = text.length * 7; // approximate width
		if (stelle < links - 2 || stelle > rechts + 2) return;
		if (da.some((p) => Math.abs(p.x - stelle) < Math.max(klasse === 'year' ? 42 : 30, (p.w + w) / 2 + 6))) return;
		da.push({ x: stelle, w, text, klasse });
	};
	for (let b = start; b <= start + n; b++) if (b % 12 === 0 && (yearOf(b) % schritt === 0 || n <= 36)) setze(x(b), String(yearOf(b)), 'year');
	if (n <= 24) for (let b = start; b < start + n; b++) if (b % 3 === 0 && b % 12 !== 0) setze(x(b), MON_KURZ[b % 12], '');
	if (start % 12 !== 0) setze(x(start), monthShort(start), '');
	return da.map((p) => (
		<text key={p.x} className={`axis-label ${p.klasse}`} x={p.x} y={y} textAnchor="middle">
			{p.text}
		</text>
	));
}

let messer: CanvasRenderingContext2D | null | undefined;
/** Width of a label in 12 px bold (flags, milestones) */
export function textBreite(t: string): number {
	messer ??= document.createElement('canvas').getContext('2d');
	if (!messer) return t.length * 7;
	messer.font = '700 12px Manrope, system-ui, sans-serif';
	return messer.measureText(t).width;
}
