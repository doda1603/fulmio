import { t } from '@lingui/core/macro';
import { currencyFlag, type CurrencyPair } from '$lib/currencies';
import type { ForexFavorite } from '$lib/forexService';

export type SortMode = 'newest' | 'alpha';

const STAR =
	'M11.48 3.499a.562.562 0 011.04 0l2.125 5.111a.563.563 0 00.475.345l5.518.442c.499.04.701.663.321.988l-4.204 3.602a.563.563 0 00-.182.557l1.285 5.385a.562.562 0 01-.84.61l-4.725-2.885a.563.563 0 00-.586 0L6.982 20.54a.562.562 0 01-.84-.61l1.285-5.386a.562.562 0 00-.182-.557l-4.204-3.602a.563.563 0 01.321-.988l5.518-.442a.563.563 0 00.475-.345L11.48 3.5z';

interface Props {
	favorites: ForexFavorite[];
	sortMode: SortMode;
	onSortMode: (mode: SortMode) => void;
	/** The pair on screen is a favorite */
	saved: boolean;
	onToggle: () => void;
	onSelect: (pair: CurrencyPair) => void;
	onRemove: (id: number) => void;
}

const ORDER: Record<SortMode, (a: ForexFavorite, b: ForexFavorite) => number> = {
	alpha: (a, b) => (a.base + a.quote).localeCompare(b.base + b.quote),
	newest: (a, b) => (b.created_at || '').localeCompare(a.created_at || '')
};

export function Favorites({ favorites, sortMode, onSortMode, saved, onToggle, onSelect, onRemove }: Props) {
	return (
		<div className="mt-6 bg-white/60 dark:bg-gray-900/60 backdrop-blur-lg rounded-2xl border border-white/20 dark:border-gray-700/50 p-4 sm:p-5">
			<div className="flex items-center justify-between mb-3">
				<h2 className="text-sm font-semibold text-slate-700 dark:text-slate-300 flex items-center gap-2">
					<svg className="w-4 h-4 text-yellow-500" viewBox="0 0 24 24" fill="currentColor">
						<path d={STAR} />
					</svg>
					{t`Favoriten`}
				</h2>
				<div className="flex items-center gap-2">
					<button
						type="button"
						className={`flex items-center gap-1 px-3 py-1.5 rounded-full text-xs font-medium transition-colors ${
							saved ? 'bg-yellow-100 text-yellow-700 dark:bg-yellow-900/30 dark:text-yellow-300' : 'bg-indigo-100 text-indigo-700 dark:bg-indigo-900/30 dark:text-indigo-300'
						}`}
						onClick={onToggle}
					>
						<svg className="w-4 h-4" viewBox="0 0 24 24" {...(saved ? { fill: 'currentColor' } : { fill: 'none', stroke: 'currentColor', strokeWidth: 2 })}>
							<path strokeLinecap="round" strokeLinejoin="round" d={STAR} />
						</svg>
						{saved ? t`Gespeichert` : t`Speichern`}
					</button>
					<select
						className="text-xs px-2 py-1 rounded-lg bg-slate-100 dark:bg-gray-800 border-0 text-slate-600 dark:text-slate-300 focus:ring-2 focus:ring-indigo-500"
						aria-label={t`Reihenfolge`}
						value={sortMode}
						onChange={(event) => onSortMode(event.target.value as SortMode)}
					>
						<option value="newest">{t`Neueste`}</option>
						<option value="alpha">A-Z</option>
					</select>
				</div>
			</div>

			{favorites.length > 0 ? (
				<div className="flex flex-wrap gap-2">
					{[...favorites].sort(ORDER[sortMode]).map((favorite) => (
						<div key={favorite.id} className="group flex items-center rounded-full bg-slate-100 dark:bg-gray-800 overflow-hidden">
							<button
								type="button"
								className="flex items-center gap-2 px-3 py-2 hover:bg-slate-200 dark:hover:bg-gray-700 transition-colors"
								onClick={() => onSelect({ base: favorite.base, quote: favorite.quote })}
							>
								<span className="text-lg">{currencyFlag(favorite.base)}</span>
								<span className="font-medium text-sm text-slate-700 dark:text-slate-200">{favorite.base}</span>
								<svg className="w-3 h-3 text-slate-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
									<path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M14 5l7 7m0 0l-7 7m7-7H3" />
								</svg>
								<span className="font-medium text-sm text-slate-700 dark:text-slate-200">{favorite.quote}</span>
								<span className="text-lg">{currencyFlag(favorite.quote)}</span>
							</button>
							<button
								type="button"
								className="px-2 py-2 text-slate-400 hover:text-red-500 hover:bg-red-50 dark:hover:bg-red-900/30 transition-colors opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
								title={t`Entfernen`}
								onClick={() => onRemove(favorite.id)}
							>
								<svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
									<path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M6 18L18 6M6 6l12 12" />
								</svg>
							</button>
						</div>
					))}
				</div>
			) : (
				<p className="text-sm text-slate-400 dark:text-slate-500 text-center py-2">{t`Speichere häufig genutzte Währungspaare als Favoriten`}</p>
			)}
		</div>
	);
}
