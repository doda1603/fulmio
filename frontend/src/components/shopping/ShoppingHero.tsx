import { plural, t } from '@lingui/core/macro';
import { locale } from '$lib/i18n/language';
import type { ReactNode } from 'react';
import type { ShoppingView } from '$lib/shoppingView';
import { Icon } from '../ui/Icon';

export type SyncState = 'live' | 'pending' | 'offline';

interface Props {
	view: ShoppingView;
	sync: SyncState;
	/** Changes that wait for a connection. */
	pendingCount: number;
	caption: string;
	onSend: () => void;
	onOpenStats: () => void;
	/** Lower part, on lists shared with others. */
	children: ReactNode;
}

/** Up to this many items the hero draws one tick each, beyond that a plain bar. */
const MAX_TICKS = 40;

/** The receipt: how much is left, how far the trip is, whether the list is in sync */
export function ShoppingHero({ view, sync, pendingCount, caption, onSend, onOpenStats, children }: Props) {
	const { myStats, otherMembers } = view;
	const open = view.activeItems.length;
	const done = view.recentlyDone.length;

	return (
		<section className="sl-hero mt-4 rounded-[1.75rem] p-4 sm:p-5" aria-label={t`Stand der Liste`}>
			<div className="flex items-center gap-3">
				<p className="m-0 flex min-w-0 flex-1 items-center gap-2 text-[13px] text-white/75" role="status">
					<span className={`sl-live-dot sl-live-${sync}`} aria-hidden="true" />
					<span className="line-clamp-2 min-w-0 leading-snug">
						{sync === 'offline'
							? t`Offline, Änderungen bleiben gespeichert`
							: sync === 'pending'
								? plural(pendingCount, { one: '# Änderung ausstehend', other: '# Änderungen ausstehend' })
								: otherMembers.length > 0
									? t`Live mit ${otherMembers.join(', ')}`
									: t`Auf dem Stand`}
					</span>
					{sync === 'pending' && (
						<button type="button" className="shrink-0 font-semibold text-white underline underline-offset-2" onClick={onSend}>
							{t`Jetzt senden`}
						</button>
					)}
				</p>
				<button
					type="button"
					className="sl-hero-tile inline-flex h-10 shrink-0 items-center gap-1.5 rounded-full px-3 text-[13px] font-semibold"
					onClick={onOpenStats}
					aria-haspopup="dialog"
					aria-label={myStats ? t`Punkte und Statistik, Level ${myStats.level.level}, ${myStats.points} Punkte` : t`Punkte und Statistik`}
				>
					<Icon name="trophy" className="h-4 w-4 text-(--sl-hero-volt)" />
					{myStats ? (
						<span className="tabular-nums">
							{t`Lv. ${myStats.level.level} · ${myStats.points.toLocaleString(locale)} P`}
						</span>
					) : (
						t`Punkte`
					)}
				</button>
			</div>

			<div className="mt-4 flex items-end gap-4">
				<p className="m-0 shrink-0">
					<span className="sl-display block text-[56px] leading-[0.85] tabular-nums sm:text-[68px]">{open}</span>
					<span className="mt-1.5 block text-[13px] text-white/70">{plural(open, { one: 'offen', other: 'offen' })}</span>
				</p>
				<div className="min-w-0 flex-1 pb-0.5">
					{open + done > 0 && <Progress done={done} total={open + done} />}
					<p className="m-0 mt-2 truncate text-[13px] text-white/75">{caption}</p>
				</div>
			</div>

			{children}
		</section>
	);
}

function Progress({ done, total }: { done: number; total: number }) {
	return (
		<div className="flex h-9 items-end gap-[3px]" role="progressbar" aria-label={t`Einkaufsfortschritt`} aria-valuemin={0} aria-valuemax={total} aria-valuenow={done}>
			{total <= MAX_TICKS ? (
				Array.from({ length: total }, (_, index) => <span key={index} className={`sl-tick ${index < done ? 'sl-tick-on' : ''}`} />)
			) : (
				<span className="h-2 w-full overflow-hidden rounded-full bg-white/15">
					<span className="block h-full rounded-full bg-(--sl-hero-volt) transition-[width] duration-500" style={{ width: `${(done / total) * 100}%` }} />
				</span>
			)}
		</div>
	);
}
