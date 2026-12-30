import { t } from '@lingui/core/macro';
import { useState } from 'react';
import { updateReady } from '$lib/pwa/appUpdate';
import { useStore } from '$lib/react/useStore';
import { Icon } from './ui/Icon';
import { UpdateBar, updateButton } from './UpdateBar';

/** The page on the web has a new version ready, see lib/pwa/appUpdate.ts. */
export function UpdateNotice() {
	const ready = useStore(updateReady);
	const [dismissed, setDismissed] = useState(false);
	const [loading, setLoading] = useState(false);

	return (
		<UpdateBar show={ready && !dismissed} text={t`Neue Version ist da`} onLater={() => setDismissed(true)}>
			<button
				type="button"
				onClick={() => {
					setLoading(true);
					window.location.reload();
				}}
				disabled={loading}
				className={updateButton}
			>
				<Icon name="arrows-clockwise" className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
				{t`Neu laden`}
			</button>
		</UpdateBar>
	);
}
