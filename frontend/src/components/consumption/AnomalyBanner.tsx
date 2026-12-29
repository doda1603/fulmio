export function AnomalyBanner({ message }: { message: string }) {
	return (
		<div className="flex items-start gap-3 rounded-2xl border border-red-200/70 bg-red-50 p-4 dark:border-red-500/20 dark:bg-red-500/10" role="status">
			<span className="text-xl leading-none" aria-hidden="true">⚠️</span>
			<div className="min-w-0">
				<p className="text-sm font-semibold text-red-800 dark:text-red-300">Auffälliger Verbrauch</p>
				<p className="mt-0.5 text-sm text-red-700 dark:text-red-400">{message}</p>
			</div>
		</div>
	);
}
