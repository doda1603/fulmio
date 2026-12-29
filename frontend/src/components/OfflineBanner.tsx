import { t } from '@lingui/core/macro';
import { useEffect, useEffectEvent, useState } from 'react';
import { locale } from '$lib/i18n/language';
import { getPendingMutationCount, isOffline, lastSyncTime, syncPendingMutations } from '$lib/offlineService';
import { useStore } from '$lib/react/useStore';

const COUNT_INTERVAL_MS = 10_000;
const RESULT_MS = 3_000;

export function OfflineBanner() {
	const offline = useStore(isOffline);
	const lastSync = useStore(lastSyncTime);
	const [pendingCount, setPendingCount] = useState(0);
	const [syncing, setSyncing] = useState(false);
	const [result, setResult] = useState<{ synced: number; failed: number } | null>(null);

	const count = useEffectEvent(() => void getPendingMutationCount().then(setPendingCount));

	// Also at once when the connection is back
	useEffect(() => {
		count();
		const timer = setInterval(count, COUNT_INTERVAL_MS);
		return () => clearInterval(timer);
	}, [offline]);

	async function sync() {
		setSyncing(true);
		setResult(null);
		try {
			setResult(await syncPendingMutations());
			setPendingCount(await getPendingMutationCount());
			setTimeout(() => setResult(null), RESULT_MS);
		} catch (error) {
			console.error('Sync failed:', error);
		}
		setSyncing(false);
	}

	return (
		<>
			{offline && (
				<div className="bg-amber-500 dark:bg-amber-600 text-white px-4 py-1.5">
					<div className="container mx-auto flex items-center justify-center gap-2">
						<svg className="w-4 h-4 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
							<path
								strokeLinecap="round"
								strokeLinejoin="round"
								strokeWidth="2"
								d="M18.364 5.636a9 9 0 010 12.728m0 0l-12.728-12.728m12.728 12.728L5.636 5.636m12.728 12.728a9 9 0 01-12.728 0m12.728 0L5.636 5.636"
							/>
						</svg>
						<span className="text-sm font-medium">Offline</span>
						<span className="text-xs opacity-90 hidden sm:inline">{t`— Änderungen werden später synchronisiert`}</span>
					</div>
				</div>
			)}

			{!offline && pendingCount > 0 && (
				<div className="fixed bottom-4 right-4 z-50">
					<button
						type="button"
						onClick={sync}
						disabled={syncing}
						className="flex items-center gap-2 bg-blue-600 hover:bg-blue-700 disabled:bg-blue-400 text-white px-4 py-2 rounded-full shadow-lg transition-colors"
					>
						<svg className={`w-4 h-4 ${syncing ? 'animate-spin' : ''}`} fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
							{(syncing ? REFRESH : result ? CHECK : CLOUD_OFF).map((d) => (
								<path key={d} strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d={d} />
							))}
						</svg>
						<span className="text-sm">{syncing ? t`Synchronisiere...` : result ? t`${result.synced} synchronisiert` : t`${pendingCount} ausstehend`}</span>
					</button>
				</div>
			)}

			{lastSync && !offline && (
				<div className="fixed bottom-4 left-4 z-40 text-xs text-gray-500 dark:text-gray-400">
					{t`Letzte Sync: ${lastSync.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' })}`}
				</div>
			)}
		</>
	);
}

const REFRESH = ['M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15'];
const CHECK = ['M5 13l4 4L19 7'];
const CLOUD_OFF = ['M3 15a4 4 0 004 4h9a5 5 0 10-.1-9.999 5.002 5.002 0 10-9.78 2.096A4.001 4.001 0 003 15z', 'M3 3l18 18'];
