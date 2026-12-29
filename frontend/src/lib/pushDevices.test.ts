import { expect, it } from 'vitest';
import { onOtherDevices, otherDevicesLabel } from './pushDevices';

it('counts in words for one', () => {
	expect(otherDevicesLabel(1)).toBe('ein anderes Gerät');
	expect(otherDevicesLabel(3)).toBe('3 andere Geräte');
	expect(onOtherDevices(1)).toBe('auf einem anderen Gerät');
	expect(onOtherDevices(3)).toBe('auf 3 anderen Geräten');
});
