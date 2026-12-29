import { GLYPHS, type IconName } from '$lib/icons/glyphs';

interface Props {
	name: IconName;
	/** Size and color via classes, default 20 px in the text color */
	className?: string;
	/** Tinted area behind the outline (Phosphor Duotone) */
	duotone?: boolean;
	/** Without a label the icon is purely decorative and hidden from screen readers */
	label?: string;
}

export function Icon({ name, className = 'h-5 w-5', duotone = false, label }: Props) {
	// An unknown name draws nothing instead of throwing: it may come from data, such as a
	// category the backend adds later, and must not take the whole page down.
	const glyph = GLYPHS[name] as (typeof GLYPHS)[IconName] | undefined;
	const markup = glyph ? (duotone ? glyph.t : '') + glyph.p : '';
	return (
		<svg viewBox="0 0 256 256" fill="currentColor" className={`shrink-0 ${className}`} role={label ? 'img' : undefined} aria-label={label} aria-hidden={label ? undefined : 'true'} focusable="false">
			<g dangerouslySetInnerHTML={{ __html: markup }} />
		</svg>
	);
}
