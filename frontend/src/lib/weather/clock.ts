import { readable, type Readable } from '../store';

/**
 * Shared minute clock for the weather views. Emits a fresh `Date` at every
 * full minute while subscribed, pauses while the page is hidden and emits
 * immediately when it becomes visible again. SSR-safe: without `document`
 * it only provides the creation time.
 */
export function createMinuteClock(): Readable<Date> {
  let current = new Date();
  return readable(current, (tell) => {
    if (typeof document === 'undefined' || typeof window === 'undefined') {
      return;
    }

    const set = (now: Date) => {
      current = now;
      tell(now);
    };

    let timer: ReturnType<typeof setTimeout> | null = null;

    const clear = () => {
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
    };

    const schedule = () => {
      clear();
      if (document.hidden) return;
      const now = Date.now();
      const delay = 60_000 - (now % 60_000);
      timer = setTimeout(() => {
        timer = null;
        set(new Date());
        schedule();
      }, delay);
    };

    const onVisibility = () => {
      if (document.hidden) {
        clear();
        return;
      }
      set(new Date());
      schedule();
    };

    // Within the same minute the old object stays: React takes a new one for a change.
    const now = new Date();
    if (Math.floor(now.getTime() / 60_000) !== Math.floor(current.getTime() / 60_000)) set(now);
    schedule();
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      clear();
      document.removeEventListener('visibilitychange', onVisibility);
    };
  });
}

/** App-wide instance; components read it with `useStore(minuteClock)`. */
export const minuteClock: Readable<Date> = createMinuteClock();
