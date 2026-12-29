import { NAV_ICONS } from '$lib/navItems';

export function NavIcon({ name, className = 'w-5 h-5' }: { name: string; className?: string }) {
	return (
		<svg className={className} fill="none" stroke="currentColor" viewBox="0 0 24 24">
			<path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d={NAV_ICONS[name] ?? ''} />
			{name === 'admin' && <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d={NAV_ICONS.admin2} />}
		</svg>
	);
}
