import { writable } from '../store';
import { pushService } from '../pushService';

/** Selected plants as comma-separated DWD keys, empty means: show all. */
export const pollenSelection = writable('');

let loading: Promise<void> | null = null;

/** Loads the selection once per session; without a login it stays empty. */
export function loadPollenSelection(): Promise<void> {
  loading ??= pushService.getPreferences().then((prefs) => {
    if (prefs) pollenSelection.set(prefs.pollen_types);
  });
  return loading;
}
