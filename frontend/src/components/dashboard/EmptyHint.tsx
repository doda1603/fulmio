import { Icon } from '../ui/Icon';
import { ACCENTS, caption, type Accent } from './ui';

export function EmptyHint({ text, action, accent }: { text: string; action: string; accent: Accent }) {
	return (
		<>
			<p className={`${caption} m-0`}>{text}</p>
			<p className={`m-0 mt-auto flex items-center gap-1 pt-2 text-sm font-semibold ${ACCENTS[accent].text}`}>
				{action}
				<Icon name="arrow-right" className="h-4 w-4 transition-transform duration-200 group-hover:translate-x-1" duotone />
			</p>
		</>
	);
}
