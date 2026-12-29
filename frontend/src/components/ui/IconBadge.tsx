import type { IconName } from '$lib/icons/glyphs';
import { Icon } from './Icon';

interface Props {
	name: IconName;
	/** Background and icon color, e.g. "bg-sky-50 text-sky-600 dark:bg-sky-900/30 dark:text-sky-400" */
	className?: string;
	size?: 'sm' | 'md';
}

/** Round badge for card headers */
export function IconBadge({ name, className = 'bg-gray-100 text-gray-600 dark:bg-zinc-800 dark:text-gray-300', size = 'md' }: Props) {
	return (
		<span className={`flex shrink-0 items-center justify-center rounded-full ${size === 'sm' ? 'h-8 w-8' : 'h-10 w-10'} ${className}`} aria-hidden="true">
			<Icon name={name} duotone className={size === 'sm' ? 'h-[18px] w-[18px]' : 'h-[22px] w-[22px]'} />
		</span>
	);
}
