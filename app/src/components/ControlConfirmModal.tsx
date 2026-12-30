import React, {useEffect, useRef, useState} from 'react';
import {AlertTriangle, ShieldCheck, X} from 'lucide-react';
import type {TranslationDict} from '../i18n/translations.ts';
import type {ControlActionType, ControlAuditEntry} from '../types/snapshot.ts';

export interface PendingControlModalRequest {
  action: ControlActionType;
  targetType: ControlAuditEntry['targetType'];
  targetId: string;
  targetLabel: string;
}

interface ControlConfirmModalProps {
  request: PendingControlModalRequest | null;
  onCancel: () => void;
  onConfirm: (payload: {reason: string; steerPrompt?: string}) => void;
  t: TranslationDict;
}

const FOCUSABLE_SELECTOR =
  'button:not([disabled]), textarea:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])';

export function ControlConfirmModal({
  request,
  onCancel,
  onConfirm,
  t,
}: ControlConfirmModalProps) {
  const [reason, setReason] = useState('');
  const [steerPrompt, setSteerPrompt] = useState('');
  const dialogRef = useRef<HTMLDivElement>(null);
  const reasonInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!request) return;
    setReason('');
    setSteerPrompt('');
    const previouslyFocused = document.activeElement as HTMLElement | null;
    const focusTimer = window.setTimeout(() => {
      reasonInputRef.current?.focus();
    }, 15);

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onCancel();
        return;
      }
      if (e.key === 'Tab' && dialogRef.current) {
        const focusables = Array.from(
          dialogRef.current.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)
        ).filter((el) => el.offsetParent !== null);
        if (focusables.length === 0) {
          e.preventDefault();
          return;
        }
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        if (e.shiftKey) {
          if (document.activeElement === first || !dialogRef.current.contains(document.activeElement)) {
            e.preventDefault();
            last.focus();
          }
        } else if (
          document.activeElement === last ||
          !dialogRef.current.contains(document.activeElement)
        ) {
          e.preventDefault();
          first.focus();
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.clearTimeout(focusTimer);
      window.removeEventListener('keydown', handleKeyDown);
      previouslyFocused?.focus?.();
    };
  }, [request, onCancel]);

  if (!request) return null;

  const actionLabelMap: Record<ControlActionType, string> = {
    'approve-permission': t.controlActionApprovePerm,
    'deny-permission': t.controlActionDenyPerm,
    'stop-card': t.controlActionStopCard,
    'steer-card': t.controlActionSteerCard,
    'toggle-kill-switch': t.controlActionKillSwitch,
    'pause-queue': t.controlActionPauseQueue,
    'resume-queue': t.controlActionResumeQueue,
    'undo-control': t.controlUndoBtn,
  };

  const canSubmit = reason.trim().length > 0;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSubmit) return;
    onConfirm({
      reason: reason.trim(),
      steerPrompt: request.action === 'steer-card' ? steerPrompt.trim() : undefined,
    });
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="control-confirm-title"
      aria-describedby="control-confirm-desc"
    >
      <div
        className="fixed inset-0 bg-[var(--glass-scrim)] backdrop-blur-md"
        onClick={onCancel}
        aria-hidden="true"
      />

      <div
        ref={dialogRef}
        className="liquid-glass-drawer relative z-10 w-full max-w-lg rounded-2xl p-6 flex flex-col gap-4"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span className="h-9 w-9 rounded-xl bg-amber-500/15 border border-amber-500/35 text-amber-800 dark:text-amber-200 inline-flex items-center justify-center shrink-0">
              <AlertTriangle className="h-5 w-5" aria-hidden="true" />
            </span>
            <h2
              id="control-confirm-title"
              className="text-lg leading-7 font-bold text-slate-900 dark:text-white"
            >
              {t.controlConfirmTitle}
            </h2>
          </div>

          <button
            type="button"
            onClick={onCancel}
            aria-label={t.controlConfirmCancelBtn}
            className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl text-slate-700 dark:text-slate-200 hover:bg-indigo-500/10 focus-visible:outline-2 focus-visible:outline-indigo-600 transition shrink-0"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <p id="control-confirm-desc" className="text-xs leading-5 text-slate-600 dark:text-slate-300">
          {t.controlConfirmDesc}
        </p>

        <div className="rounded-xl p-3.5 border border-[var(--surface-divider)] bg-indigo-500/8 flex flex-col gap-1">
          <span className="text-xs leading-4 font-bold text-indigo-800 dark:text-indigo-200">
            {actionLabelMap[request.action]}
          </span>
          <span className="text-sm leading-5 font-medium text-slate-900 dark:text-white">
            {request.targetLabel}
          </span>
          <span className="font-mono text-xs leading-4 text-slate-500 dark:text-slate-400">
            {request.targetType}:{request.targetId}
          </span>
        </div>

        <form onSubmit={handleSubmit} className="flex flex-col gap-3">
          {request.action === 'steer-card' && (
            <label className="flex flex-col gap-1.5">
              <span className="text-xs leading-4 font-medium text-slate-700 dark:text-slate-200">
                {t.controlConfirmSteerLabel}
              </span>
              <textarea
                rows={2}
                value={steerPrompt}
                onChange={(e) => setSteerPrompt(e.target.value)}
                placeholder={t.controlConfirmSteerPlaceholder}
                className="w-full rounded-xl p-3 text-sm leading-5 bg-white/80 dark:bg-slate-900/70 border border-[var(--glass-rim-subtle)] text-slate-900 dark:text-white focus-visible:outline-2 focus-visible:outline-indigo-600"
              />
            </label>
          )}

          <label className="flex flex-col gap-1.5">
            <span className="text-xs leading-4 font-medium text-slate-700 dark:text-slate-200">
              {t.controlConfirmReasonLabel} *
            </span>
            <input
              ref={reasonInputRef}
              type="text"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder={t.controlConfirmReasonPlaceholder}
              required
              className="min-h-[44px] w-full rounded-xl px-3 text-sm leading-5 bg-white/80 dark:bg-slate-900/70 border border-[var(--glass-rim-subtle)] text-slate-900 dark:text-white focus-visible:outline-2 focus-visible:outline-indigo-600"
            />
          </label>

          <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-[var(--surface-divider)]">
            <button
              type="button"
              onClick={onCancel}
              className="min-h-[44px] px-4 rounded-xl text-sm leading-5 font-medium text-slate-700 dark:text-slate-200 hover:bg-indigo-500/10 focus-visible:outline-2 focus-visible:outline-indigo-600 transition"
            >
              {t.controlConfirmCancelBtn}
            </button>
            <button
              type="submit"
              disabled={!canSubmit}
              className="min-h-[44px] px-4 inline-flex items-center gap-2 rounded-xl text-sm leading-5 font-medium bg-indigo-600 text-white hover:bg-indigo-700 disabled:opacity-45 disabled:cursor-not-allowed focus-visible:outline-2 focus-visible:outline-indigo-600 transition"
            >
              <ShieldCheck className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{t.controlConfirmSubmitBtn}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
