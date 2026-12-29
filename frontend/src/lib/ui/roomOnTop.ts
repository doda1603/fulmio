/**
 * What stands above the header of a page, for scrolling below it: the bar of a running conversation of
 * Crew, or else the room for the clock in the apps. In the browser mostly 0.
 */
export const roomOnTop = (): number =>
	document.querySelector('[data-call-bar]')?.getBoundingClientRect().height ?? (parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--safe-top')) || 0);
