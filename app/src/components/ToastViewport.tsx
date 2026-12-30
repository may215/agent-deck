import {CheckCircle2, Copy, ShieldAlert, X} from 'lucide-react';
import type {TranslationDict} from '../i18n/translations.ts';

export interface ToastMessage {
  id: string;
  type: 'success' | 'error';
  message: string;
  copyText?: string;
}

interface ToastViewportProps {
  toasts: ToastMessage[];
  onDismiss: (id: string) => void;
  onCopy: (text: string) => void;
  t: TranslationDict;
}

export function ToastViewport({toasts, onDismiss, onCopy, t}: ToastViewportProps) {
  if (toasts.length === 0) return null;

  return (
    <div
      aria-live="polite"
      className="fixed bottom-4 end-4 z-50 flex flex-col gap-3 w-[min(360px,calc(100vw-32px))]"
    >
      {toasts.map((toast) => {
        const isError = toast.type === 'error';
        return (
          <div
            key={toast.id}
            role={isError ? 'alert' : 'status'}
            className={[
              'liquid-glass-drawer rounded-2xl p-4 flex items-start justify-between gap-3',
              isError ? 'border-red-500/40 dark:border-red-400/40' : 'border-emerald-500/35',
            ].join(' ')}
          >
            <div className="flex items-start gap-3 min-w-0">
              {isError ? (
                <ShieldAlert className="h-5 w-5 text-red-700 dark:text-red-400 shrink-0 mt-0.5" />
              ) : (
                <CheckCircle2 className="h-5 w-5 text-emerald-700 dark:text-emerald-400 shrink-0 mt-0.5" />
              )}
              <p className="text-sm leading-5 font-medium text-slate-900 dark:text-slate-100 break-words">
                {toast.message}
              </p>
            </div>
            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={() => onCopy(toast.copyText ?? toast.message)}
                aria-label={t.copy}
                title={t.copy}
                className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-lg text-slate-700 dark:text-slate-200 hover:bg-indigo-500/10 focus-visible:outline-2 focus-visible:outline-indigo-600 active:scale-95 transition"
              >
                <Copy className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => onDismiss(toast.id)}
                aria-label={t.dismiss}
                title={t.dismiss}
                className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-lg text-slate-700 dark:text-slate-200 hover:bg-indigo-500/10 focus-visible:outline-2 focus-visible:outline-indigo-600 active:scale-95 transition"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>
        );
      })}
    </div>
  );
}
