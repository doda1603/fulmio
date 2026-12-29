import { t } from '@lingui/core/macro';
import { useState } from 'react';
import { currencyFlag, currencyLabel, searchCurrencies } from '$lib/currencies';

interface Props {
	label: string;
	value: string;
	open: boolean;
	onOpen: (open: boolean) => void;
	onSelect: (code: string) => void;
	/** Where the list opens, below or above */
	className: string;
}

export function CurrencyPicker({ label, value, open, onOpen, onSelect, className }: Props) {
	const [query, setQuery] = useState('');
	return (
		<div data-currency-picker>
			<div className="block text-xs font-medium text-slate-500 dark:text-slate-400 mb-2 uppercase tracking-wide">{label}</div>
			<div className="relative">
				<button
					type="button"
					aria-expanded={open}
					className="w-full flex items-center gap-3 px-4 py-4 rounded-2xl bg-slate-50 dark:bg-gray-800 border-2 border-transparent hover:border-indigo-200 dark:hover:border-indigo-800 focus:border-indigo-500 dark:focus:border-indigo-500 focus:outline-none transition-all duration-200"
					onClick={() => onOpen(!open)}
				>
					<span className="text-3xl">{currencyFlag(value)}</span>
					<div className="flex-1 text-left">
						<div className="font-bold text-lg text-slate-900 dark:text-white">{value}</div>
						<div className="text-sm text-slate-500 dark:text-slate-400">{currencyLabel(value)}</div>
					</div>
					<svg
						className={`w-5 h-5 text-slate-400 transition-transform duration-200 ${open ? 'rotate-180' : ''}`}
						fill="none"
						viewBox="0 0 24 24"
						stroke="currentColor"
					>
						<path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M19 9l-7 7-7-7" />
					</svg>
				</button>

				{open && (
					<div
						className={`absolute z-30 left-0 right-0 ${className} bg-white dark:bg-gray-800 rounded-2xl border border-slate-200 dark:border-gray-700 shadow-2xl shadow-black/10 dark:shadow-black/30 overflow-hidden`}
					>
						<div className="p-3 border-b border-slate-100 dark:border-gray-700">
							<input
								className="w-full px-4 py-3 rounded-xl bg-slate-50 dark:bg-gray-900 border-0 text-slate-900 dark:text-white placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500"
								placeholder={t`Währung suchen...`}
								aria-label={t`Währung suchen`}
								value={query}
								onChange={(event) => setQuery(event.target.value)}
							/>
						</div>
						<div className="max-h-64 overflow-y-auto overscroll-contain">
							{searchCurrencies(query).map((currency) => (
								<button
									key={currency.code}
									type="button"
									className={`w-full flex items-center gap-3 px-4 py-3 hover:bg-indigo-50 dark:hover:bg-indigo-900/30 transition-colors text-left ${
										currency.code === value ? 'bg-indigo-50 dark:bg-indigo-900/30' : ''
									}`}
									onClick={() => {
										onSelect(currency.code);
										onOpen(false);
										setQuery('');
									}}
								>
									<span className="text-2xl">{currency.flag}</span>
									<span className="font-bold text-slate-900 dark:text-white w-12">{currency.code}</span>
									<span className="text-slate-500 dark:text-slate-400 text-sm truncate">{currency.label}</span>
								</button>
							))}
						</div>
					</div>
				)}
			</div>
		</div>
	);
}
