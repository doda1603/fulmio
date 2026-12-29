import { t } from '@lingui/core/macro';
import { LegalLinks } from './legal/LegalLinks';
import { PageLink } from './ui/PageLink';

export function Footer() {
	return (
		<footer className="chrome-footer border-t mt-16">
			<div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 pb-24 md:pb-8">
				<div className="flex flex-col items-center justify-center space-y-4">
					<LegalLinks className="text-sm text-(--chrome-dim)" />
					<div className="text-center">
						<p className="text-sm text-(--chrome-dim)">© {new Date().getFullYear()} Fulmio</p>
						<p className="text-sm text-(--chrome-dim)">
							Made with <span className="text-(--chrome-danger)">❤</span> by doda1603
						</p>
						<p className="text-xs text-(--chrome-faint)">
							{t`Symbole:`}{' '}
							<a href="https://phosphoricons.com" className="underline-offset-2 hover:underline">
								Phosphor
							</a>{' '}
							{t`· Schrift:`}{' '}
							<a href="https://github.com/github/mona-sans" className="underline-offset-2 hover:underline">
								Mona Sans
							</a>{' '}
							·{' '}
							<PageLink href="/lizenzen" className="underline-offset-2 hover:underline">
								Open Source
							</PageLink>
						</p>
					</div>
				</div>
			</div>
		</footer>
	);
}
