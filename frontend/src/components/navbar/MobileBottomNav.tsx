import { t } from '@lingui/core/macro';
import { useState, type MouseEvent } from 'react';
import { useLocation } from 'react-router';
import { useBackClose } from '$lib/react/useBackClose';
import { PageLink } from '../ui/PageLink';
import type { NavProps } from './DesktopNav';
import { NavIcon } from './NavIcon';

const TABS = 4;
/**
 * Each tab gets the room its name needs, and what is left over is shared. With equal widths a name of two words
 * broke into two lines although there was room, and its icon sat higher than the others.
 */
const TAB = 'chrome-tab flex flex-col items-center justify-center flex-auto gap-1';
/** The width keeps short names easy to hit. It stands here, so that a tab never gets narrower than its name. */
const CAPTION = 'chrome-caption min-w-10 text-center';

/** data-bottom-nav lets a page with its own bar above the keyboard hide this one meanwhile. */
export function MobileBottomNav({ items, isActive, onLogout }: Pick<NavProps, 'items' | 'isActive' | 'onLogout'>) {
	const { pathname } = useLocation();
	const [showMore, setShowMore] = useState(false);
	const overflow = items.slice(TABS);
	const close = () => setShowMore(false);
	useBackClose(showMore, close);

	// Tapping the active tab again scrolls to the top, as in native apps
	function onTabClick(event: MouseEvent, href: string) {
		close();
		if (pathname !== href) return;
		event.preventDefault();
		window.scrollTo({ top: 0, behavior: 'smooth' });
	}

	return (
		<>
			<nav data-bottom-nav className="chrome-bar chrome-bar-bottom md:hidden fixed bottom-0 inset-x-0 z-50 border-t pb-[env(safe-area-inset-bottom)]">
				<div
					className="flex items-stretch justify-around h-16 px-2"
					style={{ paddingLeft: 'max(0.5rem, env(safe-area-inset-left))', paddingRight: 'max(0.5rem, env(safe-area-inset-right))' }}
				>
					{items.slice(0, TABS).map((item) => (
						<PageLink
							key={item.href}
							href={item.href}
							onClick={(event) => onTabClick(event, item.href)}
							aria-current={isActive(item.href) ? 'page' : undefined}
							className={TAB}
						>
							<span className="relative">
								{isActive(item.href) && <span className="chrome-pip absolute -inset-1.5" />}
								<span className="relative">
									<NavIcon name={item.icon} className="w-6 h-6" />
								</span>
							</span>
							<span className={CAPTION}>{item.label}</span>
						</PageLink>
					))}

					{overflow.length > 0 && (
						<button type="button" onClick={() => setShowMore(!showMore)} data-active={showMore} className={TAB}>
							<NavIcon name={showMore ? 'close' : 'more'} className="w-6 h-6" />
							<span className={CAPTION}>{t`Mehr`}</span>
						</button>
					)}
				</div>
			</nav>

			{showMore && (
				<>
					<button type="button" className="md:hidden fixed inset-0 z-40 bg-black/30 backdrop-blur-sm" onClick={close} aria-label={t`Menü schließen`} />
					<div className="md:hidden fixed bottom-16 inset-x-0 z-40 pb-[env(safe-area-inset-bottom)] animate-slide-up">
						<div className="chrome-menu mx-3 mb-2 shadow-2xl overflow-hidden">
							<div className="grid grid-cols-3 gap-1 p-3">
								{overflow.map((item) => (
									<PageLink
										key={item.href}
										href={item.href}
										onClick={close}
										aria-current={isActive(item.href) ? 'page' : undefined}
										className="chrome-menu-item flex flex-col items-center gap-1.5 py-3 px-2"
									>
										<NavIcon name={item.icon} className="w-6 h-6" />
										<span className="chrome-caption truncate w-full text-center">{item.label}</span>
									</PageLink>
								))}
							</div>
							<div className="chrome-divider border-t p-2">
								<button
									type="button"
									onClick={() => {
										close();
										onLogout();
									}}
									className="chrome-menu-item chrome-menu-item-danger w-full flex items-center justify-center gap-2 py-2.5 text-sm font-medium"
								>
									<NavIcon name="logout" className="w-5 h-5" />
									{t`Abmelden`}
								</button>
							</div>
						</div>
					</div>
				</>
			)}
		</>
	);
}
