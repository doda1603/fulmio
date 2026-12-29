import { t } from '@lingui/core/macro';
import { useTransition } from 'react';
import { shoppersLine, sinceLabel, type Shopper } from '$lib/shoppingTrip';
import { Icon } from '../ui/Icon';

interface Props {
	/** The own trip, null while at home. */
	mine: Shopper | null;
	/** Others who are out for this list. */
	others: Shopper[];
	/** Push is off on this device: offer it to those who just missed the message. */
	offerPush: boolean;
	onTrip: (shopping: boolean) => Promise<void>;
	onOpenPush: () => void;
}

const tile = 'inline-flex h-11 shrink-0 items-center justify-center gap-2 rounded-full px-4 text-sm font-semibold transition active:scale-[0.97] disabled:opacity-60';

/** Lower part of the receipt, only on lists shared with others */
export function ShoppingTripBar({ mine, others, offerPush, onTrip, onOpenPush }: Props) {
	const [busy, startTransition] = useTransition();
	const setTrip = (shopping: boolean) => startTransition(() => onTrip(shopping));

	return (
		<div className="mt-4 border-t border-white/10 pt-3" role="status">
			{others.length > 0 && (
				<div className="mb-3 flex items-start gap-2.5 text-sm leading-snug">
					<Icon name="shopping-cart-simple" className="mt-px h-[18px] w-[18px] shrink-0 text-(--sl-hero-volt)" />
					<p className="m-0 min-w-0">
						<span className="font-semibold">{shoppersLine(others)}.</span>{' '}
						{!mine && (
							<>
								<span className="text-white/75">{t`Was fehlt noch?`}</span>{' '}
								{offerPush && (
									<button type="button" className="font-semibold text-white/90 underline underline-offset-2" onClick={onOpenPush}>
										{t`Beim nächsten Mal Bescheid bekommen`}
									</button>
								)}
							</>
						)}
					</p>
				</div>
			)}
			{mine ? (
				<div className="flex items-center gap-3">
					<p className="m-0 min-w-0 flex-1 text-sm leading-snug">
						<span className="font-semibold">{t`Du kaufst ein`}</span> <span className="text-white/75">{sinceLabel(mine)}</span>
					</p>
					<button type="button" className={`${tile} sl-volt`} disabled={busy} onClick={() => setTrip(false)}>
						<Icon name="check" className="h-4 w-4" />
						{t`Fertig`}
					</button>
				</div>
			) : (
				<button type="button" className={`${tile} sl-hero-tile w-full sm:w-auto`} disabled={busy} onClick={() => setTrip(true)}>
					<Icon name="shopping-cart-simple" className="h-[18px] w-[18px] text-(--sl-hero-volt)" />
					{others.length > 0 ? t`Ich gehe auch einkaufen` : t`Ich gehe jetzt einkaufen`}
				</button>
			)}
		</div>
	);
}
