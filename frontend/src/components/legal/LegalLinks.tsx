import { t } from '@lingui/core/macro';
import { LEGAL_PAGES, legalReady } from '$lib/legal/operator';
import { PageLink } from '../ui/PageLink';

/** Nothing until the pages may count */
export function LegalLinks({ className, link }: { className?: string; link?: string }) {
	if (!legalReady) return null;
	return (
		<nav className={`flex flex-wrap justify-center gap-x-4 gap-y-1 ${className ?? ''}`} aria-label={t`Rechtliches`}>
			{LEGAL_PAGES.map(({ href, label }) => (
				<PageLink key={href} href={href} className={link ?? 'underline-offset-2 hover:underline'}>
					{label}
				</PageLink>
			))}
		</nav>
	);
}
