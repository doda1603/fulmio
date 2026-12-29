/** Fetches the code of a page ahead of time. The router puts in what it takes, see src/router.tsx. */
let load: (href: string) => void = () => {};

export const preloadPage = (href: string): void => load(href);

export function setPreload(how: (href: string) => void): void {
	load = how;
}
