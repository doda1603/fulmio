import { t } from '@lingui/core/macro';
import { useEffect, useState, type CSSProperties, type ReactNode } from 'react';
import { locale } from '$lib/i18n/language';
import { useReducedMotion } from '$lib/react/reducedMotion';
import '../financePlan/fonts.css';
import { Icon } from '../ui/Icon';
import css from './Showcase.module.css';

// Small living excerpts of the modules, drawn instead of photographed: they speak the language of the
// page and stay sharp. People and amounts are invented. What moves in begins anew whenever the scene
// comes on (`.on`), --i says in which order.

const inTurn = (i: number) => ({ '--i': i }) as CSSProperties;

export function CrewScene() {
	return (
		<div className={css.chat}>
			<p className={css.who} style={inTurn(0)}>
				<span className={css.face}>ma</span>
				maya
			</p>
			<Bubble turn={0.4} time="13:02">
				{t`Samstag auf den Grat? Minus sechs, aber kaum Wind`}
			</Bubble>
			<Bubble turn={1.6} time="13:05" mine liked>
				{t`Bin dabei, ich bringe Kuchen mit`}
			</Bubble>
			<Bubble turn={3} time="13:11">
				{t`Um sieben bei dir. Bitte nicht wieder verschlafen`}
			</Bubble>
			<Bubble turn={4.2} time="13:12" mine>
				{t`Das war einmal!`}
			</Bubble>
		</div>
	);
}

interface BubbleProps {
	turn: number;
	time: string;
	mine?: boolean;
	liked?: boolean;
	children: ReactNode;
}

function Bubble({ turn, time, mine = false, liked = false, children }: BubbleProps) {
	return (
		<p className={`${css.bubble} ${mine ? css.mine : ''} ${liked ? css.liked : ''}`} style={inTurn(turn)}>
			{children}
			<span className={css.stamp}>
				{time}
				{mine && <Icon name="checks" className={css.ticks} />}
			</span>
			{liked && (
				<span className={css.like}>
					<span>❤️</span>1
				</span>
			)}
		</p>
	);
}

/** How much the models agree, the further ahead the less */
const AGREEMENT = [94, 86, 58];

/** Stands on the lake, the landscape itself lies behind the whole stage (Landscape.tsx) */
export function WeatherScene() {
	const [today] = useState(() => new Date());
	return (
		<div className={css.agreement}>
			<span className={css.agreementText}>{t`So einig sind sich die Modelle`}</span>
			{AGREEMENT.map((score, i) => {
				const day = new Date(today.getFullYear(), today.getMonth(), today.getDate() + i + 1);
				return (
					<span key={score} className={css.day}>
						<svg viewBox="0 0 36 36" className={css.ring}>
							<circle cx="18" cy="18" r="15.9" />
							<circle className={score < 70 ? css.unsure : css.sure} cx="18" cy="18" r="15.9" pathLength="100" style={{ '--score': score } as CSSProperties} />
							<text x="18" y="22">
								{score}
							</text>
						</svg>
						{day.toLocaleDateString(locale, { weekday: 'short' })}
					</span>
				);
			})}
		</div>
	);
}

const ALL_ITEMS = 18;
const IN_TROLLEY = 9;

/** `on`: on show. While it leaves it stays as it was in the end. */
export function ShoppingScene({ on }: { on: boolean }) {
	return <Trolley key={on ? 'on' : 'off'} on={on} />;
}

function Trolley({ on }: { on: boolean }) {
	const calm = useReducedMotion();
	const [ticked, setTicked] = useState(on && !calm ? 0 : 2);

	useEffect(() => {
		if (!on || calm) return;
		const timers = [1, 2].map((count) => setTimeout(() => setTicked(count), 100 + count * 1200));
		return () => timers.forEach(clearTimeout);
	}, [on, calm]);

	const items = [
		{ name: t`Bananen`, note: '6' },
		{ name: t`Tomaten`, note: '500 g' },
		{ name: t`Kaffee`, note: t`wieder fällig`, due: true }
	];
	return (
		<div className={css.shop}>
			<div className={css.trip}>
				<div className={css.tripRow}>
					<span className={css.open}>{ALL_ITEMS - IN_TROLLEY - ticked}</span>
					<span className={css.bars}>
						{Array.from({ length: ALL_ITEMS }, (_, i) => (
							<span key={i} className={i < IN_TROLLEY + ticked ? css.full : ''} />
						))}
					</span>
				</div>
				<p className={css.offline}>
					<Icon name="wifi-slash" className={css.offlineIcon} />
					{t`Kein Empfang. Abgehaktes geht später raus.`}
				</p>
			</div>
			<ul className={css.items}>
				{items.map(({ name, note, due }, i) => (
					<li key={name} className={i < ticked ? css.done : ''}>
						<span className={css.tick}>
							<Icon name="check" className={css.tickIcon} />
						</span>
						<span className={css.itemName}>{name}</span>
						<span className={due ? css.due : css.note}>{note}</span>
					</li>
				))}
			</ul>
		</div>
	);
}

const CURVE = 'M4 170C60 164 120 134 172 84C190 66 204 58 222 57C256 56 292 64 331 108';

/** The capital over a whole life, its goals like stars above it */
export function PlanScene() {
	const goals = [
		{ x: 48, y: 163, up: 41, turn: 1, name: t`Neue Küche` },
		{ x: 116, y: 131, up: 39, turn: 2, name: t`Weltreise` },
		{ x: 207, y: 59, up: 29, turn: 3.4, name: t`Ruhestand ab ${2058}` }
	];
	const until = new Date(2084, 7).toLocaleDateString(locale, { month: 'long', year: 'numeric' });
	return (
		<div className={css.plan}>
			<p className={css.capital}>
				{t`Kapital im ${until}`}
				<span className={css.sum}>{(549_028).toLocaleString(locale, { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 })}</span>
			</p>
			<svg viewBox="0 0 335 200" className={css.chart}>
				<defs>
					<linearGradient id="au-plan-area" x1="0" y1="0" x2="0" y2="1">
						<stop offset="0" stopColor="#e0b45c" stopOpacity="0.34" />
						<stop offset="1" stopColor="#e0b45c" stopOpacity="0" />
					</linearGradient>
				</defs>
				<path className={css.area} d={`${CURVE}V178H4Z`} fill="url(#au-plan-area)" />
				<path className={css.curve} d={CURVE} pathLength="1" />
				{goals.map(({ x, y, up, turn, name }) => (
					<g key={name} className={css.goal} style={inTurn(turn)}>
						<line x1={x} x2={x} y1={y} y2={y - up} />
						<circle className={css.halo} cx={x} cy={y} r="7" />
						<circle cx={x} cy={y} r="3" />
						<text x={x} y={y - up - 7}>
							{name}
						</text>
					</g>
				))}
				{[2030, 2045, 2060, 2075].map((year, i) => (
					<text key={year} className={css.year} x={34 + i * 91} y="196">
						{year}
					</text>
				))}
			</svg>
		</div>
	);
}
