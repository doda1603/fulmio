/** Names other devices within a sentence: "an ein anderes Gerät", "an 3 andere Geräte". */
export function otherDevicesLabel(count: number): string {
	return count === 1 ? 'ein anderes Gerät' : `${count} andere Geräte`;
}

/** The same after "auf": "auf einem anderen Gerät", "auf 3 anderen Geräten". */
export function onOtherDevices(count: number): string {
	return count === 1 ? 'auf einem anderen Gerät' : `auf ${count} anderen Geräten`;
}
