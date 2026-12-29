// Shared class strings for the shopping list. The look and the --sl-* colours sit
// in shopping.css: ink on paper with a volt accent.
// Inputs keep 16px text, below that iOS zooms into the field.

export const card = 'sl-card rounded-[1.5rem]';

export const kicker = 'text-[11px] font-semibold uppercase tracking-[0.18em] text-(--sl-ink-3)';

const focusRing = 'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--sl-focus)';

export const btnRound = `sl-btn inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-(--sl-ink-2) transition active:scale-95 ${focusRing}`;

export const btnPrimary = `sl-volt inline-flex items-center justify-center gap-2 rounded-full px-5 py-2.5 text-sm font-semibold transition active:scale-[0.97] disabled:opacity-50 disabled:active:scale-100 ${focusRing}`;

export const btnGlass = `sl-btn inline-flex items-center justify-center gap-2 rounded-full px-4 py-2.5 text-sm font-medium text-(--sl-ink) transition active:scale-[0.97] disabled:opacity-50 ${focusRing}`;

export const btnDanger = `sl-danger inline-flex items-center justify-center gap-2 rounded-full px-5 py-2.5 text-sm font-semibold transition active:scale-[0.97] disabled:opacity-50 ${focusRing}`;

/** Quiet text button, for "Abbrechen" beside a primary button. */
export const btnText = `inline-flex items-center justify-center rounded-full px-4 py-2.5 text-sm font-medium text-(--sl-ink-2) transition hover:text-(--sl-ink) active:scale-[0.97] ${focusRing}`;

export function chip(active: boolean): string {
	return `inline-flex h-10 shrink-0 items-center gap-1.5 rounded-full px-3.5 text-sm font-medium transition active:scale-[0.97] ${focusRing} ${
		active ? 'sl-volt' : 'sl-btn text-(--sl-ink-2) hover:text-(--sl-ink)'
	}`;
}

export const input =
	'sl-input w-full rounded-2xl px-3.5 py-3 text-base text-(--sl-ink) placeholder:text-(--sl-ink-4) focus:outline-none';

export const label = 'mb-1.5 block text-xs font-medium text-(--sl-ink-3)';

/** Segmented switch: wrapper and one option. */
export const seg = 'sl-seg inline-grid auto-cols-fr grid-flow-col rounded-full p-1';

export function segOption(active: boolean): string {
	return `h-8 rounded-full px-3 text-[13px] font-medium transition ${focusRing} ${
		active ? 'sl-seg-on text-(--sl-ink)' : 'text-(--sl-ink-3) hover:text-(--sl-ink)'
	}`;
}
