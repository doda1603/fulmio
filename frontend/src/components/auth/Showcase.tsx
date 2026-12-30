import { t } from '@lingui/core/macro';
import { useEffect, useEffectEvent, useRef, useState, type ComponentProps, type ReactNode } from 'react';
import { timeOfDayCelestial, timeOfDayScene } from '$lib/dashboardInsights';
import { SELECTABLE_MODULES } from '$lib/moduleCatalog';
import { useReducedMotion } from '$lib/react/reducedMotion';
import { besides, sceneTime, tourOn, type ShowScene, type ShowState } from '$lib/showcase';
import { getMoonPhase } from '$lib/weather/astronomy';
import { horizontalSwipe } from '$lib/weather/horizontalSwipe';
import { Icon } from '../ui/Icon';
import { SkyStage } from '../weather/SkyStage';
import type { Landscape as View } from './Landscape';
import type { Room } from './landscapePainter';
import { Brand, Vow } from './parts';
import { CrewScene, PlanScene, ShoppingScene, WeatherScene } from './scenes';
import css from './Showcase.module.css';

const WORDS: Record<ShowScene, { title: string; text: string }> = {
	crew: {
		title: t`Freunde und Gruppen in einer App`,
		text: t`Chats wie im Messenger, Server für alle zusammen, dazu Anrufe mit Bild. Ein Benutzername genügt.`
	},
	weather: {
		title: t`Die Vorhersage sagt dir, wie sicher sie ist`,
		text: t`Drei Modelle und 122 Läufe statt einer Zahl. Und die Berge sind echt, hier die von Banff.`
	},
	shopping_list: {
		title: t`Funktioniert auch im Laden ohne Empfang`,
		text: t`Lernt die Reihenfolge deiner Gänge und weiß, wann der Kaffee wieder fällig ist.`
	},
	finance_plan: {
		title: t`Reicht das Geld? Bis ans Lebensende gerechnet`,
		text: t`Mit Rente, Krediten und Steuern. So verschlüsselt, dass auch der Betreiber ihn nicht lesen kann.`
	}
};

type LandscapeView = typeof View;

// The landscape is the heaviest part of this page and seldom the first scene: it comes behind everything else.
let Landscape: LandscapeView | null = null;
const loadLandscape = async () => (Landscape = (await import('./Landscape')).Landscape);

interface Props {
	/** At least one, the first is the one to begin with */
	scenes: readonly ShowScene[];
	/** Goes once through all scenes by itself, until somebody touches it */
	tour?: boolean;
	/** The page consists of nothing else, its name is the heading then */
	alone?: boolean;
	/** At the top right */
	corner?: ReactNode;
	/** Buttons below the choice */
	children?: ReactNode;
}

/** What Fulmio can do: a scene per module under one sky, which moves on through the day with them */
export function Showcase({ scenes, tour = false, alone = false, corner, children }: Props) {
	const calm = useReducedMotion();
	const root = useRef<HTMLElement>(null);
	const [today] = useState(() => new Date());
	const [{ at, touring }, setState] = useState<ShowState>(() => ({ at: scenes[0], touring: tour && scenes.length > 1 }));
	/** A scene is only built once somebody gets to see it, and stays so that it can fade out */
	const [seen, setSeen] = useState<readonly ShowScene[]>([at]);
	if (!seen.includes(at)) setSeen([...seen, at]);

	const [view, layout] = useLayout();
	useEffect(() => {
		if (scenes.includes('weather')) loadLandscape().catch(() => {}); // tried again once it is on
	}, [scenes]);

	const choose = (next: ShowScene) => setState({ at: next, touring: false });
	const stop = useEffectEvent(() => setState((last) => (last.touring ? { ...last, touring: false } : last)));
	const swipe = useEffectEvent((direction: 1 | -1) => choose(besides(scenes, at, direction)));

	useEffect(() => {
		const node = root.current!;
		const held = () => stop();
		const letGo = horizontalSwipe(node, { onSwipe: (direction) => swipe(direction) });
		node.addEventListener('pointerdown', held);
		node.addEventListener('keydown', held);
		return () => {
			letGo();
			node.removeEventListener('pointerdown', held);
			node.removeEventListener('keydown', held);
		};
	}, []);

	const time = sceneTime(at, today);
	const phase = getMoonPhase(today);

	return (
		<section ref={root} className={css.stage} data-scene={at} data-alone={alone || undefined} aria-label={t`Was Fulmio kann`}>
			<SkyStage scene={timeOfDayScene(time)} celestial={timeOfDayCelestial(time)} moon={{ illumination: phase.illumination, waxing: phase.isWaxing }} variant="panel" />
			{layout && seen.includes('weather') && (
				<div className={`${css.landscape} ${at === 'weather' ? css.on : ''}`} aria-hidden="true">
					<LandscapeLater room={layout.room} active={at === 'weather'} />
				</div>
			)}
			<div className={css.shade} aria-hidden="true" />

			<div className={css.top}>
				<Brand heading={alone} />
				{corner && <div className="ml-auto">{corner}</div>}
			</div>

			<div ref={view} className={css.view} style={{ fontSize: layout?.text }} aria-hidden="true">
				{scenes.map(
					(scene) =>
						seen.includes(scene) && (
							<div key={scene} className={`${css.scene} ${scene === at ? css.on : ''}`}>
								{scene === 'crew' && <CrewScene />}
								{scene === 'weather' && <WeatherScene />}
								{scene === 'shopping_list' && <ShoppingScene on={scene === at} />}
								{scene === 'finance_plan' && <PlanScene />}
							</div>
						)
				)}
			</div>

			<div className={css.words}>
				{scenes.map((scene) => (
					<div key={scene} className={scene === at ? css.on : ''}>
						<h2 className="au-display">{WORDS[scene].title}</h2>
						<p>{WORDS[scene].text}</p>
					</div>
				))}
			</div>

			{scenes.length > 1 && (
				<div className={css.pick} role="group" aria-label={t`Modul zeigen`}>
					{scenes.map((scene) => {
						const { name, glyph } = SELECTABLE_MODULES.find((mod) => mod.key === scene)!;
						return (
							<button key={scene} type="button" aria-pressed={scene === at} onClick={() => choose(scene)}>
								<Icon name={glyph} className={css.pickIcon} />
								{name}
								<span className={css.track}>
									<span className={touring && !calm ? css.running : ''} onAnimationEnd={() => setState((last) => (last.touring ? tourOn(scenes, last) : last))} />
								</span>
							</button>
						);
					})}
				</div>
			)}

			{children && <div className={css.actions}>{children}</div>}
			<Vow className={css.vow} />
		</section>
	);
}

/** Until it is there, and if it cannot be loaded, the scene has its sky */
function LandscapeLater(props: ComponentProps<LandscapeView>) {
	const [Loaded, setLoaded] = useState(() => Landscape);
	useEffect(() => {
		let current = true;
		loadLandscape().then(
			(loaded) => {
				if (current) setLoaded(() => loaded);
			},
			() => {}
		);
		return () => {
			current = false;
		};
	}, []);
	return Loaded && <Loaded {...props} />;
}

interface Layout {
	/** Of the landscape: the header above, the waterline in the lower part of the view */
	room: Room;
	/** px, everything in a scene is measured in it. Container units (cqh) came out as 0 here in Chrome 156. */
	text: number;
}

function layoutOf(view: HTMLElement, stage: HTMLElement): Layout {
	const { offsetTop, clientWidth: width, clientHeight: height } = view;
	// Next to the form it does not have to fill the width
	const text = Math.min(height * 0.052, width * 0.043, Math.max(16.25, width * 0.0265), 23);
	return {
		// On a phone held sideways there is no view, only the words with the landscape behind them
		room: { width: stage.clientWidth, height: stage.clientHeight, headroom: offsetTop, horizon: Math.round(Math.max(offsetTop + height * 0.72, stage.clientHeight * 0.36)) },
		text: Math.round(Math.max(9, text) * 4) / 4
	};
}

function useLayout(): [view: (node: HTMLElement | null) => (() => void) | undefined, layout: Layout | null] {
	const [layout, setLayout] = useState<Layout | null>(null);

	function view(node: HTMLElement | null) {
		const stage = node?.parentElement;
		if (!node || !stage) return;
		const measure = () => {
			const next = layoutOf(node, stage);
			setLayout((last) => (JSON.stringify(last) === JSON.stringify(next) ? last : next));
		};
		measure();
		const observer = new ResizeObserver(measure);
		observer.observe(node);
		observer.observe(stage);
		return () => observer.disconnect();
	}

	return [view, layout];
}
