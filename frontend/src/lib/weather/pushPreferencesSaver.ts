import type { PushPreferences } from './pushPreferences';

/** Pause after the last change, so that quick toggling stays a single request. */
export const PUSH_SAVE_DELAY_MS = 600;

export interface PushPreferencesSaver {
  /** Send after the pause, only the latest state counts. */
  schedule: (prefs: PushPreferences) => void;
  /** On leaving, lose nothing that is still waiting in the queue. */
  leave: () => void;
}

/** Saves one after another, so an older request does not overtake a newer one. */
export function createPushPreferencesSaver(
  save: (prefs: PushPreferences) => Promise<boolean>,
  onFailed: () => void,
): PushPreferencesSaver {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let pending: PushPreferences | null = null;
  let saving = false;

  async function flush() {
    timer = null;
    if (saving) return;
    saving = true;
    while (pending) {
      const next: PushPreferences = pending;
      pending = null;
      if (!(await save(next))) onFailed();
    }
    saving = false;
  }

  return {
    schedule(prefs) {
      pending = prefs;
      if (timer) clearTimeout(timer);
      timer = setTimeout(flush, PUSH_SAVE_DELAY_MS);
    },
    leave() {
      if (!timer) return;
      clearTimeout(timer);
      void flush();
    },
  };
}
