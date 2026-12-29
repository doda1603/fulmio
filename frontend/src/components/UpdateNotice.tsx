import { t } from '@lingui/core/macro';
import { useState } from 'react';
import { updateReady } from '$lib/pwa/appUpdate';
import { fly, usePresence } from '$lib/react/transitions';
import { useStore } from '$lib/react/useStore';
import { Icon } from './ui/Icon';

/** At the top, because at the bottom there is navigation, an input bar or a card depending on the page. Below sheets (z-[60]). */
export function UpdateNotice() {
	const ready = useStore(updateReady);
	const [dismissed, setDismissed] = useState(false);
	const [loading, setLoading] = useState(false);
	const [mounted, notice] = usePresence(ready && !dismissed, fly({ y: -24, duration: 200 }));
	if (!mounted) return null;

	return (
		<div className="pointer-events-none fixed inset-x-0 top-[calc(var(--safe-top)+var(--call-bar,0px)+0.75rem)] z-[55] flex justify-center px-3">
			<div
				role="status"
				ref={notice}
				className="pointer-events-auto flex items-center gap-1 rounded-full border border-white/15 bg-[#0c1033] py-1.5 pl-4 pr-1.5 text-sm text-white shadow-xl shadow-black/30"
			>
				<span className="mr-2 font-medium">{t`Neue Version ist da`}</span>
				<button
					type="button"
					onClick={() => {
						setLoading(true);
						window.location.reload();
					}}
					disabled={loading}
					className="flex min-h-10 items-center gap-1.5 rounded-full bg-[#ffd43b] px-4 font-semibold text-[#0c1033] transition-opacity hover:opacity-90 disabled:opacity-70"
				>
					<Icon name="arrows-clockwise" className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
					{t`Neu laden`}
				</button>
				<button type="button" onClick={() => setDismissed(true)} aria-label={t`Später`} className="grid h-10 w-10 place-items-center rounded-full text-white/70 hover:text-white">
					<Icon name="x" className="h-4 w-4" />
				</button>
			</div>
		</div>
	);
}
