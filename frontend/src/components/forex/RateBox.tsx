import { t } from '@lingui/core/macro';
import type { CurrencyPair } from '$lib/currencies';
import { locale } from '$lib/i18n/language';
import type { Rate } from './useRate';

const RESULT = new Intl.NumberFormat(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export function RateBox({ pair: { base, quote }, amount, rate, timestamp, error, loading, refresh }: { pair: CurrencyPair; amount: number } & Rate) {
	return (
		<>
			<div className="mt-6 p-5 rounded-2xl bg-gradient-to-r from-indigo-500 to-cyan-500 text-white">
				{loading ? (
					<div className="flex items-center justify-center gap-2">
						<svg className="animate-spin w-5 h-5" fill="none" viewBox="0 0 24 24">
							<circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
							<path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
						</svg>
						<span>{t`Lade Kurs...`}</span>
					</div>
				) : error ? (
					<div className="text-center text-red-100">{error}</div>
				) : rate !== null ? (
					<div className="text-center">
						<div className="text-3xl sm:text-4xl font-bold mb-1">
							{RESULT.format(amount * rate)} {quote}
						</div>
						<div className="text-white/70 text-sm">
							1 {base} = {rate.toFixed(4)} {quote}
						</div>
					</div>
				) : (
					<div className="text-center text-white/70">{t`Wähle Währungen aus`}</div>
				)}
			</div>

			<div className="flex items-center justify-between text-xs text-slate-400 dark:text-slate-500">
				<span>{timestamp ? t`Aktualisiert: ${new Date(timestamp * 1000).toLocaleString(locale)}` : ''}</span>
				<button
					type="button"
					className="flex items-center gap-1 px-3 py-1.5 rounded-full hover:bg-slate-100 dark:hover:bg-gray-800 transition-colors disabled:opacity-50"
					onClick={refresh}
					disabled={loading}
				>
					<svg className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} fill="none" viewBox="0 0 24 24" stroke="currentColor">
						<path
							strokeLinecap="round"
							strokeLinejoin="round"
							strokeWidth="2"
							d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15"
						/>
					</svg>
					<span>{t`Aktualisieren`}</span>
				</button>
			</div>
		</>
	);
}
