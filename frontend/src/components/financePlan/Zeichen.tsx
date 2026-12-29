import type { ComponentProps, ReactNode } from 'react';

/* The icons of the finance plan, drawn on 24 × 24 with a 1.7 px stroke */
const FORMEN = {
	plus: <path d="M12 5v14M5 12h14" />,
	edit: (
		<>
			<path d="M4 20h4L19 9l-4-4L4 16v4z" />
			<path d="M13.5 6.5l4 4" />
		</>
	),
	copy: (
		<>
			<rect x="8" y="8" width="12" height="12" rx="2" />
			<path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2" />
		</>
	),
	trash: <path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3" />,
	x: <path d="M6 6l12 12M18 6L6 18" />,
	dots: (
		<>
			<circle cx="5" cy="12" r="1.3" fill="currentColor" />
			<circle cx="12" cy="12" r="1.3" fill="currentColor" />
			<circle cx="19" cy="12" r="1.3" fill="currentColor" />
		</>
	),
	chev: <path d="M9 6l6 6-6 6" />,
	sun: (
		<>
			<circle cx="12" cy="12" r="4" />
			<path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
		</>
	),
	moon: <path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z" />,
	auto: (
		<>
			<circle cx="12" cy="12" r="8" />
			<path d="M12 4a8 8 0 0 1 0 16z" fill="currentColor" />
		</>
	),
	ok: (
		<>
			<circle cx="12" cy="12" r="9" />
			<path d="M8 12.5l2.7 2.7L16 9.8" />
		</>
	),
	warn: (
		<>
			<circle cx="12" cy="12" r="9" />
			<path d="M12 7.5v5.5M12 16.5v.01" />
		</>
	),
	folder: <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />,
	down: <path d="M12 4v11M7 10l5 5 5-5M5 20h14" />,
	up: <path d="M12 16V5M7 10l5-5 5 5M5 20h14" />,
	table: (
		<>
			<rect x="3" y="4" width="18" height="16" rx="2" />
			<path d="M3 10h18M9 10v10" />
		</>
	),
	reset: <path d="M4 12a8 8 0 1 0 2.3-5.7M4 4v4h4" />,
	swap: <path d="M4 8h14M14 4l4 4-4 4M20 16H6M10 12l-4 4 4 4" />,
	undo: (
		<>
			<path d="M9 14L4 9l5-5" />
			<path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11" />
		</>
	),
	history: (
		<>
			<path d="M3.5 12a8.5 8.5 0 1 0 2.5-6" />
			<path d="M3.5 4v4h4" />
			<path d="M12 8v4.5l3 2" />
		</>
	),
	key: (
		<>
			<circle cx="8" cy="15" r="4" />
			<path d="M11 12l8-8M16 7l2.5 2.5M14 9l2 2" />
		</>
	),
	lock: (
		<>
			<rect x="5" y="10.5" width="14" height="10" rx="2" />
			<path d="M8 10.5V7.5a4 4 0 0 1 8 0v3" />
		</>
	),
	search: (
		<>
			<circle cx="10.5" cy="10.5" r="6" />
			<path d="M15 15l5 5" />
		</>
	),
} satisfies Record<string, ReactNode>;

export type ZeichenName = keyof typeof FORMEN;

export function Zeichen({ name, size, ...rest }: { name: ZeichenName; size?: number } & Omit<ComponentProps<'svg'>, 'name' | 'children'>) {
	const urteil = name === 'ok' || name === 'warn';
	return (
		<svg
			viewBox="0 0 24 24"
			fill="none"
			stroke="currentColor"
			strokeWidth="1.7"
			strokeLinecap="round"
			strokeLinejoin="round"
			aria-hidden="true"
			className={urteil ? 'status-icon' : undefined}
			width={size}
			height={size}
			{...rest}
		>
			{FORMEN[name]}
		</svg>
	);
}
