import { useSyncExternalStore } from 'react';

export interface Toast {
	id: number;
	text: string;
	failed: boolean;
}

const SHOW_MS = 2600;
const FAILED_SHOW_MS = 6000;

// Outside of React, so a message survives the change to another admin page.
let toast: Toast | null = null;
let nextId = 0;
let timer: ReturnType<typeof setTimeout> | undefined;
const listeners = new Set<() => void>();

function set(next: Toast | null): void {
	toast = next;
	for (const listener of listeners) listener();
}

function show(text: string, failed: boolean): void {
	clearTimeout(timer);
	set({ id: nextId++, text, failed });
	timer = setTimeout(() => set(null), failed ? FAILED_SHOW_MS : SHOW_MS);
}

export function showToast(text: string): void {
	show(text, false);
}

export function showError(text: string): void {
	show(text, true);
}

function subscribe(listener: () => void): () => void {
	listeners.add(listener);
	return () => listeners.delete(listener);
}

export function useToast(): Toast | null {
	return useSyncExternalStore(subscribe, () => toast);
}
