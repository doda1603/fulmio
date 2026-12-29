import { useEffect, useSyncExternalStore } from 'react';
import type { PushDeviceView } from './device';
import { pushHere } from './pushHere';

/** Push on this device. `fresh`: asks the server again although it has been known since the start. */
export function usePushDevice(fresh = false): PushDeviceView {
	const view = useSyncExternalStore(pushHere.subscribe, pushHere.getView);
	useEffect(() => {
		if (fresh || pushHere.getView().way === null) void pushHere.sync();
	}, [fresh]);
	return view;
}
