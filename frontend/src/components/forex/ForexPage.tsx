import { t } from '@lingui/core/macro';
import { useEffect, useState } from 'react';
import { currentUser } from '$lib/authService';
import { readLastPair, rememberLastPair, type CurrencyPair } from '$lib/currencies';
import { forexUserService, type ForexFavorite } from '$lib/forexService';
import { useStore } from '$lib/react/useStore';
import { CurrencyPicker } from './CurrencyPicker';
import { Favorites, type SortMode } from './Favorites';
import { RateBox } from './RateBox';
import { useRate } from './useRate';

/** An answer or nothing: without the server the calculator works all the same. */
const orNull = <T,>(request: Promise<T>): Promise<T | null> => request.catch(() => null);

export function ForexPage() {
	const user = useStore(currentUser);
	return <Converter key={user?.id ?? ''} userId={user?.id} />;
}

function Converter({ userId }: { userId: string | undefined }) {
	const [pair, setPair] = useState<CurrencyPair>({ base: 'EUR', quote: 'USD' });
	const [amount, setAmount] = useState('1');
	const [favorites, setFavorites] = useState<ForexFavorite[]>([]);
	const [sortMode, setSortMode] = useState<SortMode>('newest');
	/** What was stored has arrived. Before that nothing is saved, or the start would overwrite it. */
	const [ready, setReady] = useState(false);
	const [open, setOpen] = useState<'base' | 'quote' | null>(null);
	const { base, quote } = pair;

	useEffect(() => {
		let current = true;
		void Promise.all([orNull(forexUserService.getSelection()), orNull(forexUserService.listFavorites()), orNull(forexUserService.getSortMode())]).then(
			([selection, list, mode]) => {
				if (!current) return;
				const last = selection?.last_base && selection.last_quote ? { base: selection.last_base, quote: selection.last_quote } : readLastPair(userId);
				if (last) setPair(last);
				if (list) setFavorites(list);
				if (mode) setSortMode(mode);
				setReady(true);
			}
		);
		return () => {
			current = false;
		};
	}, [userId]);

	useEffect(() => {
		if (!ready) return;
		rememberLastPair(userId, { base, quote });
		void orNull(forexUserService.upsertSelection(base, quote));
	}, [ready, userId, base, quote]);

	const rate = useRate(ready ? pair : null);

	// A click anywhere else closes the lists
	useEffect(() => {
		if (!open) return;
		const close = (event: MouseEvent) => {
			if (!(event.target as Element).closest('[data-currency-picker]')) setOpen(null);
		};
		window.addEventListener('click', close);
		return () => window.removeEventListener('click', close);
	}, [open]);

	const favorite = favorites.find((entry) => entry.base === base && entry.quote === quote);

	async function removeFavorite(id: number) {
		try {
			await forexUserService.deleteFavorite(id);
			setFavorites((all) => all.filter((entry) => entry.id !== id));
		} catch (error) {
			console.error('deleteFavorite failed', error);
		}
	}

	async function addFavorite() {
		try {
			await forexUserService.addFavorite(base, quote);
			setFavorites(await forexUserService.listFavorites());
		} catch (error) {
			console.error('addFavorite failed', error);
		}
	}

	return (
		<div className="max-w-lg mx-auto">
			<div className="bg-white/80 dark:bg-gray-900/80 backdrop-blur-xl border border-white/20 dark:border-gray-700/50 rounded-3xl shadow-xl shadow-indigo-500/5 dark:shadow-black/20 p-5 sm:p-8">
				<div className="text-center mb-6">
					<h1 className="text-2xl sm:text-3xl font-bold bg-gradient-to-r from-indigo-600 to-cyan-600 dark:from-indigo-400 dark:to-cyan-400 bg-clip-text text-transparent">
						{t`Währungsrechner`}
					</h1>
					<p className="text-sm text-slate-500 dark:text-slate-400 mt-1">{t`Echtzeit-Wechselkurse`}</p>
				</div>

				<div className="space-y-4">
					<CurrencyPicker
						label={t`Von`}
						value={base}
						open={open === 'base'}
						onOpen={(show) => setOpen(show ? 'base' : null)}
						onSelect={(code) => setPair({ base: code, quote })}
						className="mt-2"
					/>

					<div className="relative">
						<input
							type="number"
							min="0"
							step="0.01"
							className="w-full px-4 py-4 text-center text-2xl font-bold rounded-2xl bg-slate-50 dark:bg-gray-800 border-2 border-transparent focus:border-indigo-500 dark:focus:border-indigo-500 text-slate-900 dark:text-white focus:outline-none transition-all duration-200"
							value={amount}
							onChange={(event) => setAmount(event.target.value)}
							placeholder="0.00"
							aria-label={t`Betrag`}
						/>
					</div>

					<div className="flex justify-center -my-1">
						<button
							type="button"
							className="p-3 rounded-full bg-gradient-to-r from-indigo-500 to-cyan-500 text-white shadow-lg shadow-indigo-500/30 hover:shadow-indigo-500/50 hover:scale-110 active:scale-95 transition-all duration-200"
							title={t`Währungen tauschen`}
							onClick={() => setPair({ base: quote, quote: base })}
						>
							<svg className="w-5 h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
								<path strokeLinecap="round" strokeLinejoin="round" d="M7 16V4m0 0L3 8m4-4l4 4m6 0v12m0 0l4-4m-4 4l-4-4" />
							</svg>
						</button>
					</div>

					<CurrencyPicker
						label={t`Nach`}
						value={quote}
						open={open === 'quote'}
						onOpen={(show) => setOpen(show ? 'quote' : null)}
						onSelect={(code) => setPair({ base, quote: code })}
						className="bottom-full mb-2"
					/>

					<RateBox pair={pair} amount={Number(amount)} {...rate} />
				</div>
			</div>

			<Favorites
				favorites={favorites}
				sortMode={sortMode}
				onSortMode={(mode) => {
					setSortMode(mode);
					void orNull(forexUserService.setSortMode(mode));
				}}
				saved={favorite !== undefined}
				onToggle={() => (favorite ? removeFavorite(favorite.id) : addFavorite())}
				onSelect={setPair}
				onRemove={removeFavorite}
			/>
		</div>
	);
}
