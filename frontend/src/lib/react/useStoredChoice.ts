import { useState } from 'react';

/** One of a few settings, kept on this device. The first one counts until another is chosen. */
export function useStoredChoice<T extends string>(key: string, choices: readonly [T, ...T[]]): [choice: T, choose: (next: T) => void] {
	const [choice, setChoice] = useState(() => read(key, choices));

	function choose(next: T) {
		setChoice(next);
		write(key, next);
	}

	return [choice, choose];
}

// Safari throws when storage is blocked, the choice then only lasts as long as the page.
function read<T extends string>(key: string, choices: readonly [T, ...T[]]): T {
	try {
		const stored = localStorage.getItem(key);
		return choices.find((entry) => entry === stored) ?? choices[0];
	} catch {
		return choices[0];
	}
}

function write(key: string, value: string) {
	try {
		localStorage.setItem(key, value);
	} catch {}
}
