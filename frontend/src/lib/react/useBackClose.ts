import { useEffect, useEffectEvent } from 'react';
import { closeOnBack } from '../native/back';
import { inApp } from '../native/shell';

/**
 * Going back closes what lies on top instead of leaving the page, as apps on Android do it.
 * Only where the browser knows CloseWatcher: Safari does not, and iOS has no such button. The app
 * for Android hears the button itself.
 */
export function useBackClose(open: boolean, onClose: () => void) {
	const close = useEffectEvent(onClose);
	useEffect(() => {
		if (!open) return;
		if (inApp) return closeOnBack(() => close());
		if (!('CloseWatcher' in window)) return;
		const watcher = new CloseWatcher();
		watcher.onclose = () => close();
		return () => watcher.destroy();
	}, [open]);
}
