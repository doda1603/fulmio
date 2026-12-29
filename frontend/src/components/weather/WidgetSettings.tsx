import { t } from '@lingui/core/macro';
import { useEffect, useState } from 'react';
import { config } from '$lib/config';
import { pushService } from '$lib/pushService';
import { toast } from '$lib/ui/toast';
import { buildWidgetScript } from '$lib/weather/widgetScript';

export function WidgetSettings() {
  const [hasAccess, setHasAccess] = useState(false);
  const [script, setScript] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    let current = true;
    void pushService.hasWidgetToken().then((exists) => {
      if (current) setHasAccess(exists);
    });
    return () => {
      current = false;
    };
  }, []);

  async function create() {
    setLoading(true);
    const token = await pushService.createWidgetToken();
    setLoading(false);
    if (!token) {
      toast.error(t`Zugang konnte nicht angelegt werden`);
      return;
    }
    setHasAccess(true);
    setScript(buildWidgetScript(config.apiBaseUrl, token));
  }

  async function revoke() {
    setLoading(true);
    const ok = await pushService.deleteWidgetToken();
    setLoading(false);
    if (!ok) {
      toast.error(t`Zugang konnte nicht gelöscht werden`);
      return;
    }
    setHasAccess(false);
    setScript(null);
    toast.success(t`Zugang gelöscht`);
  }

  async function copy() {
    if (!script) return;
    try {
      await navigator.clipboard.writeText(script);
      toast.success(t`Skript kopiert`);
    } catch {
      toast.error(t`Kopieren hat nicht geklappt`);
    }
  }

  return (
    <div>
      <h4 className="text-sm font-semibold text-gray-700 dark:text-gray-300">{t`Homescreen-Widget`}</h4>
      <p className="mt-1 text-xs leading-relaxed text-gray-500 dark:text-gray-400">
        {t`Eine Web-App kann selbst kein Widget anlegen. Mit der kostenlosen iOS-App Scriptable klappt es trotzdem: Skript erzeugen, dort einfügen und als Widget auf den Home-Bildschirm legen. Es zeigt den Standardort.`}
      </p>

      {script && (
        <>
          <p className="mt-2 text-xs text-amber-800 dark:text-amber-200">
            {t`Das Skript enthält deinen Zugang und wird nur jetzt angezeigt. Ein neues Skript macht das alte ungültig.`}
          </p>
          <textarea
            readOnly
            rows={6}
            className="mt-2 w-full rounded-xl border border-gray-200 bg-gray-50 p-2 font-mono text-base text-gray-800 dark:border-zinc-600 dark:bg-zinc-800 dark:text-gray-200"
            aria-label={t`Skript für Scriptable`}
            value={script}
          />
        </>
      )}

      <div className="mt-2 flex flex-wrap gap-2">
        {script ? (
          <button
            type="button"
            className="min-h-11 rounded-xl bg-blue-600 px-4 text-sm font-medium text-white hover:bg-blue-700"
            onClick={copy}
          >
            {t`Skript kopieren`}
          </button>
        ) : (
          <button
            type="button"
            className="min-h-11 rounded-xl bg-blue-600 px-4 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-60"
            disabled={loading}
            onClick={create}
          >
            {hasAccess ? t`Neues Skript erzeugen` : t`Skript erzeugen`}
          </button>
        )}
        {hasAccess && (
          <button
            type="button"
            className="min-h-11 rounded-xl border border-gray-200 bg-white px-4 text-sm font-medium text-gray-700 hover:bg-gray-100 disabled:opacity-60 dark:border-zinc-600 dark:bg-zinc-700 dark:text-gray-200"
            disabled={loading}
            onClick={revoke}
          >
            {t`Zugang löschen`}
          </button>
        )}
      </div>
    </div>
  );
}
