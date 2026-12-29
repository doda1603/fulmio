// Recurring classes of the sign-in screen. Colours come from the --au-* variables in auth.css.

export const primaryButton =
	'au-primary flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl px-5 text-[15px] font-semibold ' +
	'transition-[transform,background-color,color] duration-150 active:scale-[0.985] ' +
	'disabled:cursor-not-allowed disabled:active:scale-100';

export const secondaryButton =
	'au-secondary flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl px-5 text-[15px] font-semibold ' +
	'transition-[transform,background-color] duration-150 active:scale-[0.985]';

export const textLink =
	'au-link rounded-md font-semibold underline decoration-(--au-line-2) decoration-1 underline-offset-[3px] ' +
	'transition-colors hover:decoration-current';

export const title = 'au-display m-0 text-[28px] leading-[1.1] text-(--au-ink) sm:text-[32px]';
export const lead = 'm-0 mt-2 text-[15px] leading-relaxed text-(--au-ink-3)';

export const spinner = 'h-4 w-4 animate-spin rounded-full border-2 border-current border-r-transparent';
