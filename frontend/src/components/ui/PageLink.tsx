import type { ComponentProps } from 'react';
import { Link } from 'react-router';
import { preloadPage } from '$lib/router/preload';

/**
 * Link to a page of the app, use it like `<a href="/weather">`. Fetches the code of the
 * page as soon as somebody points at it or touches it, the tap itself then finds it ready.
 */
export function PageLink({ href, onPointerEnter, onTouchStart, ...rest }: Omit<ComponentProps<typeof Link>, 'to'> & { href: string }) {
	return (
		<Link
			{...rest}
			to={href}
			onPointerEnter={(event) => {
				preloadPage(href);
				onPointerEnter?.(event);
			}}
			onTouchStart={(event) => {
				preloadPage(href);
				onTouchStart?.(event);
			}}
		/>
	);
}
