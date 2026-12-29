import { t } from '@lingui/core/macro';
import { useState, useTransition } from 'react';
import { GeocodingService, type Location } from '$lib/geocodingService';
import { toast } from '$lib/ui/toast';

interface Props {
  location: Location;
  /** Saves and returns the error sentence, null if it worked */
  onSave: (nickname: string) => Promise<string | null>;
  onClose: () => void;
}

export function AddFavoriteDialog({ location, onSave, onClose }: Props) {
  const [nickname, setNickname] = useState('');
  const [saving, startSaving] = useTransition();

  function save() {
    startSaving(async () => {
      const failed = await onSave(nickname);
      if (failed) {
        toast.error(failed);
        return;
      }
      onClose();
      toast.success(t`Als Favorit gespeichert`);
    });
  }

  return (
    <div className="font-weather fixed inset-0 bg-black/50 backdrop-blur-sm flex items-center justify-center z-[60] p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="add-favorite-title"
        className="bg-white dark:bg-zinc-900 dark:border dark:border-white/10 rounded-3xl p-5 sm:p-6 max-w-md w-full shadow-2xl"
      >
        <form
          onSubmit={(event) => {
            event.preventDefault();
            if (!saving) save();
          }}
        >
          <h3 id="add-favorite-title" className="text-lg font-semibold tracking-tight text-gray-800 dark:text-gray-100 mb-4">
            {t`Zu Favoriten hinzufügen`}
          </h3>

          <div className="mb-4">
            <p className="text-sm text-gray-600 dark:text-gray-300 mb-2">
              <strong>{t`Ort:`}</strong> {GeocodingService.formatLocationWithRegion(location)}
            </p>

            <label htmlFor="new-favorite-nickname" className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
              {t`Nickname (optional)`}
            </label>
            <input
              id="new-favorite-nickname"
              value={nickname}
              onChange={(event) => setNickname(event.target.value)}
              ref={focusOnMount}
              type="text"
              placeholder={t`z.B. Zuhause, Arbeit, ...`}
              className="w-full min-h-11 px-3 border border-gray-300 dark:border-white/10 rounded-xl bg-white dark:bg-zinc-800 text-gray-900 dark:text-white focus:ring-2 focus:ring-blue-500 focus:border-transparent"
            />
          </div>

          <div className="flex gap-3">
            <button
              type="submit"
              disabled={saving}
              className="flex-1 min-h-11 px-4 bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white rounded-xl font-semibold transition-colors"
            >
              {saving ? t`Speichern…` : t`Hinzufügen`}
            </button>
            <button
              type="button"
              onClick={onClose}
              className="flex-1 min-h-11 px-4 bg-gray-100 hover:bg-gray-200 dark:bg-zinc-800 dark:hover:bg-zinc-700 text-gray-700 dark:text-gray-200 rounded-xl font-medium transition-colors"
            >
              {t`Abbrechen`}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

function focusOnMount(node: HTMLInputElement | null) {
  node?.focus();
}
