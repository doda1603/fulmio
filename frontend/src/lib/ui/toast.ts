import { writable } from '../store';

export type ToastType = 'success' | 'error' | 'info';
export interface ToastItem {
  id: number;
  type: ToastType;
  message: string;
  timeout: number; // ms
}

function createToastStore() {
  const { subscribe, update } = writable<ToastItem[]>([]);
  let idCounter = 1;

  function push(type: ToastType, message: string, timeout = 2000) {
    const id = idCounter++;
    const item: ToastItem = { id, type, message, timeout };
    update((list) => [...list, item]);
    setTimeout(() => {
      update((list) => list.filter((t) => t.id !== id));
    }, timeout);
  }

  return {
    subscribe,
    success: (msg: string, timeout?: number) => push('success', msg, timeout),
    error: (msg: string, timeout?: number) => push('error', msg, timeout),
    info: (msg: string, timeout?: number) => push('info', msg, timeout),
    remove: (id: number) => update((list) => list.filter((t) => t.id !== id))
  };
}

export const toast = createToastStore();
