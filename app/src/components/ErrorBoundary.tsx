import React from 'react';
import {AlertTriangle, Home, RefreshCw} from 'lucide-react';
import {logError} from '../lib/errorLog.ts';

interface ErrorBoundaryProps {
  children: React.ReactNode;
  locale: 'he' | 'en';
  resetKey: string;
  onResetToOverview?: () => void;
}

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<ErrorBoundaryProps, ErrorBoundaryState> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = {hasError: false, message: ''};
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      message: error instanceof Error ? error.message : String(error),
    };
  }

  override componentDidCatch(error: Error): void {
    logError('react.error-boundary', error.message || 'Render failure');
  }

  override componentDidUpdate(prevProps: ErrorBoundaryProps): void {
    if (this.state.hasError && prevProps.resetKey !== this.props.resetKey) {
      this.setState({hasError: false, message: ''});
    }
  }

  private handleRetry = (): void => {
    this.setState({hasError: false, message: ''});
  };

  override render(): React.ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }

    const isHe = this.props.locale === 'he';
    const title = isHe ? 'שגיאת תצוגה במסך הנוכחי' : 'Screen render error';
    const subtitle = isHe
      ? 'אירעה תקלה בלתי צפויה ברכיב זה. שאר המסכים ממשיכים לפעול כרגיל.'
      : 'An unexpected error occurred in this view. Other views remain operational.';
    const retryLabel = isHe ? 'נסה שוב' : 'Retry view';
    const overviewLabel = isHe ? 'חזרה לסקירה' : 'Back to Overview';

    return (
      <div
        role="alert"
        className="liquid-glass-card rounded-xl p-6 sm:p-8 border-red-500/40 bg-red-500/10 flex flex-col items-start gap-4"
      >
        <div className="flex items-center gap-2.5 text-red-900 dark:text-red-200 font-bold text-base">
          <AlertTriangle className="h-5 w-5 shrink-0" aria-hidden="true" />
          <span>{title}</span>
        </div>
        <p className="text-sm text-slate-700 dark:text-slate-200">{subtitle}</p>
        {this.state.message && (
          <p className="text-xs font-mono text-red-900/90 dark:text-red-200/90 break-all">
            {this.state.message}
          </p>
        )}
        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={this.handleRetry}
            className="min-h-[44px] px-4 inline-flex items-center gap-2 rounded-xl text-xs font-medium bg-indigo-600 text-white hover:bg-indigo-700 focus-visible:outline-2 focus-visible:outline-indigo-600 transition"
          >
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
            <span>{retryLabel}</span>
          </button>
          {this.props.onResetToOverview && (
            <button
              type="button"
              onClick={() => {
                this.handleRetry();
                this.props.onResetToOverview?.();
              }}
              className="min-h-[44px] px-4 inline-flex items-center gap-2 rounded-xl text-xs font-medium border border-[var(--surface-divider)] bg-white/40 dark:bg-slate-900/40 text-slate-800 dark:text-slate-100 hover:bg-white/60 dark:hover:bg-slate-800/60 focus-visible:outline-2 focus-visible:outline-indigo-600 transition"
            >
              <Home className="h-4 w-4" aria-hidden="true" />
              <span>{overviewLabel}</span>
            </button>
          )}
        </div>
      </div>
    );
  }
}
