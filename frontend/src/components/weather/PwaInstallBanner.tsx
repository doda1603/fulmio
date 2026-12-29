import { t } from '@lingui/core/macro';
import { useEffect, useState } from 'react';
import { runsAsApp } from '$lib/native/shell';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

const DISMISS_KEY = 'superapp_pwa_install_dismissed';

const isIOS = typeof navigator !== 'undefined' && /iPhone|iPad|iPod/i.test(navigator.userAgent);

/** Neither installed already nor turned down */
function mayOffer(): boolean {
  return !runsAsApp() && localStorage.getItem(DISMISS_KEY) !== '1';
}

export function PwaInstallBanner() {
  const [offer] = useState(mayOffer);
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [visible, setVisible] = useState(offer && isIOS);

  useEffect(() => {
    if (!offer || isIOS) return;
    const onBip = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
      setVisible(true);
    };
    window.addEventListener('beforeinstallprompt', onBip);
    return () => window.removeEventListener('beforeinstallprompt', onBip);
  }, [offer]);

  async function install() {
    if (!deferredPrompt) return;
    await deferredPrompt.prompt();
    await deferredPrompt.userChoice;
    setDeferredPrompt(null);
    setVisible(false);
  }

  function dismiss() {
    localStorage.setItem(DISMISS_KEY, '1');
    setVisible(false);
  }

  if (!visible) return null;
  return (
    <div
      className={`wx-card wx-solid mb-4 flex items-center gap-2 py-1.5 pl-4 pr-1.5 ${deferredPrompt ? 'flex-wrap' : ''}`}
      role="region"
      aria-label={t`App installieren`}
    >
      <div className="min-w-40 flex-1 py-1 text-sm leading-snug text-gray-800 dark:text-gray-200">
        {isIOS ? (
          <>
            <strong className="font-semibold">{t`Als App:`}</strong>{' '}{t`Teilen → „Zum Home-Bildschirm“`}
          </>
        ) : (
          <>
            <strong className="font-semibold">{t`Als App installieren`}</strong>{' '}{t`— Wetter mit einem Tipp öffnen.`}
          </>
        )}
      </div>
      <div className="ml-auto flex shrink-0 gap-1">
        {deferredPrompt && (
          <button
            type="button"
            className="min-h-11 px-4 text-sm font-semibold rounded-full bg-blue-600 text-white hover:bg-blue-700"
            onClick={install}
          >
            {t`Installieren`}
          </button>
        )}
        <button
          type="button"
          className="min-h-11 px-4 text-sm font-semibold rounded-full text-gray-600 dark:text-white hover:bg-black/5 dark:hover:bg-white/10"
          onClick={dismiss}
        >
          {t`Später`}
        </button>
      </div>
    </div>
  );
}
