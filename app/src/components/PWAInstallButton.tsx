import {useEffect, useState} from 'react';
import {Download, Smartphone, WifiOff, X} from 'lucide-react';
import type {TranslationDict} from '../i18n/translations.ts';
import {useOnlineStatus, usePWAInstall} from '../hooks/usePWAInstall.ts';

interface PWAInstallButtonProps {
  t: TranslationDict;
  compact?: boolean;
}

export function PWAInstallButton({t, compact = false}: PWAInstallButtonProps) {
  const {isInstallable, isInstalled, isIOS, install} = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  useEffect(() => {
    if (!showIOSGuide) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setShowIOSGuide(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [showIOSGuide]);

  if (isInstalled) return null;

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={() => void install()}
        aria-label={t.pwaInstallButton}
        title={t.pwaInstallButton}
        className="min-h-[44px] px-3 inline-flex items-center gap-1.5 rounded-xl text-xs leading-4 font-medium bg-indigo-600 text-white hover:bg-indigo-700 focus-visible:outline-2 focus-visible:outline-indigo-600 shadow-sm transition whitespace-nowrap"
      >
        <Download className="h-4 w-4 shrink-0" aria-hidden="true" />
        <span className={compact ? 'hidden xl:inline' : ''}>{t.pwaInstallButton}</span>
      </button>
    );
  }

  if (isIOS) {
    return (
      <>
        <button
          type="button"
          onClick={() => setShowIOSGuide(true)}
          aria-label={t.pwaInstallIosButton}
          className="min-h-[44px] px-3 inline-flex items-center gap-1.5 rounded-xl text-xs leading-4 font-medium text-indigo-800 dark:text-indigo-200 border border-indigo-500/30 hover:bg-indigo-500/10 focus-visible:outline-2 focus-visible:outline-indigo-600 transition whitespace-nowrap"
        >
          <Smartphone className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span className={compact ? 'hidden xl:inline' : ''}>{t.pwaInstallIosButton}</span>
        </button>

        {showIOSGuide && (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-[var(--glass-scrim)] backdrop-blur-sm p-4"
            role="dialog"
            aria-modal="true"
            aria-label={t.pwaIosGuideTitle}
          >
            <div className="liquid-glass-drawer w-full max-w-sm rounded-2xl p-6 flex flex-col gap-4">
              <div className="flex items-center justify-between gap-3">
                <h3 className="text-base leading-6 font-bold text-slate-900 dark:text-white">
                  {t.pwaIosGuideTitle}
                </h3>
                <button
                  type="button"
                  onClick={() => setShowIOSGuide(false)}
                  aria-label={t.dismiss}
                  className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl text-slate-600 dark:text-slate-300 hover:bg-indigo-500/10 focus-visible:outline-2 focus-visible:outline-indigo-600"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <p className="text-sm leading-6 text-slate-700 dark:text-slate-200">
                {t.pwaIosGuideBody}
              </p>
              <button
                type="button"
                onClick={() => setShowIOSGuide(false)}
                className="min-h-[44px] w-full rounded-xl bg-indigo-600 text-white text-sm font-medium hover:bg-indigo-700 focus-visible:outline-2 focus-visible:outline-indigo-600 transition"
              >
                {t.dismiss}
              </button>
            </div>
          </div>
        )}
      </>
    );
  }

  return null;
}

export function OfflineBanner({t}: {t: TranslationDict}) {
  const isOnline = useOnlineStatus();
  if (isOnline) return null;

  return (
    <div
      role="status"
      className="fixed bottom-4 inset-x-4 sm:inset-x-auto sm:end-6 z-50 liquid-glass-chrome rounded-xl px-4 py-3 border-amber-500/50 bg-amber-500/15 flex items-center gap-2.5 text-xs leading-4 font-bold text-amber-950 dark:text-amber-100"
    >
      <WifiOff className="h-4 w-4 shrink-0 text-amber-700 dark:text-amber-300" aria-hidden="true" />
      <span>{t.pwaOfflineNotice}</span>
    </div>
  );
}
