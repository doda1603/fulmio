// Shared class strings of the dashboard. Every module keeps one accent, so its
// card is recognised by colour before the title is read.

export type Accent = 'amber' | 'cyan' | 'blue' | 'lime' | 'brass' | 'ember';

interface AccentStyle {
	/** Icon tile */
	gradient: string;
	/** Figures and links in the accent colour */
	text: string;
	/** Tinted background for pills and bars */
	tint: string;
	/** Same hue as `r g b`, for the glow of the card */
	glow: string;
}

export const ACCENTS: Record<Accent, AccentStyle> = {
	amber: {
		gradient: 'from-amber-400 to-orange-600',
		text: 'text-amber-700 dark:text-amber-300',
		tint: 'bg-amber-100 text-amber-800 dark:bg-amber-500/15 dark:text-amber-200',
		glow: '245 158 11'
	},
	cyan: {
		gradient: 'from-cyan-400 to-sky-600',
		text: 'text-cyan-700 dark:text-cyan-300',
		tint: 'bg-cyan-100 text-cyan-800 dark:bg-cyan-500/15 dark:text-cyan-200',
		glow: '6 182 212'
	},
	blue: {
		gradient: 'from-blue-400 to-indigo-600',
		text: 'text-blue-700 dark:text-blue-300',
		tint: 'bg-blue-100 text-blue-800 dark:bg-blue-500/15 dark:text-blue-200',
		glow: '59 130 246'
	},
	lime: {
		gradient: 'from-lime-400 to-green-600',
		text: 'text-lime-700 dark:text-lime-300',
		tint: 'bg-lime-100 text-lime-800 dark:bg-lime-500/15 dark:text-lime-200',
		glow: '132 204 22'
	},
	// Finance plan: brass on fir green like the page itself
	brass: {
		gradient: 'from-[#d4a24c] to-[#1f3840]',
		text: 'text-[#80570f] dark:text-[#e2bb6c]',
		tint: 'bg-[#c1933e]/15 text-[#6f4c0e] dark:bg-[#c1933e]/20 dark:text-[#f0d293]',
		glow: '193 147 62'
	},
	// Crew: the signal color of its page
	ember: {
		gradient: 'from-[#ff8a5c] to-[#c93a08]',
		text: 'text-[#c93a08] dark:text-[#ff8a5c]',
		tint: 'bg-[#ff6a3d]/15 text-[#9c2c05] dark:bg-[#ff6a3d]/20 dark:text-[#ffb79c]',
		glow: '255 106 61'
	}
};

export const figure = 'cy-figure text-3xl leading-none tracking-tight tabular-nums';

export const unit = 'text-sm font-medium text-gray-600 dark:text-gray-400';

export const caption = 'text-xs text-gray-600 dark:text-gray-300';

export const pill = 'cy-pill inline-flex items-center gap-1 px-2 py-0.5 text-xs font-semibold tabular-nums';

export const placeholder = 'animate-pulse rounded-lg bg-gray-200/80 dark:bg-gray-700/60';
