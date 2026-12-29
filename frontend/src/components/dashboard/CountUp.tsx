import { useTween } from '$lib/react/useTween';

const whole = (value: number) => String(Math.round(value));

/** A figure that counts up to its value when it appears. */
export function CountUp({ value, format = whole }: { value: number; format?: (value: number) => string }) {
	return format(useTween(value));
}
