import React from 'react';
import { AlertTriangle, RotateCcw, Home } from 'lucide-react';
import { LocaleContext, LocaleContextValue } from '@/src/i18n/LocaleContext';

interface ErrorBoundaryProps {
  children: React.ReactNode;
  /** When this value changes (e.g. the user navigates), a caught error is cleared. */
  resetKey?: string;
  onGoHome?: () => void;
}

interface ErrorBoundaryState {
  error: Error | null;
}

/** Catches render errors in a module view so the rest of the app keeps working. */
export class ErrorBoundary extends React.Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { error: null };

  static contextType = LocaleContext;

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo) {
    // Hook for error reporting (e.g. Sentry) once one is configured.
    console.error('View crashed:', error, info.componentStack);
  }

  componentDidUpdate(prevProps: ErrorBoundaryProps) {
    if (this.state.error && prevProps.resetKey !== this.props.resetKey) {
      this.setState({ error: null });
    }
  }

  render() {
    if (!this.state.error) return this.props.children;
    const { t, dir } = this.context as LocaleContextValue;
    return (
      <div role="alert" dir={dir} className="max-w-xl mx-auto my-16 p-6 rounded-2xl border border-rose-200 dark:border-rose-500/30 bg-white dark:bg-slate-900 shadow-sm text-center space-y-4">
        <div className="w-12 h-12 mx-auto rounded-xl bg-rose-50 dark:bg-rose-500/10 flex items-center justify-center">
          <AlertTriangle className="w-6 h-6 text-rose-600 dark:text-rose-400" />
        </div>
        <div className="space-y-1">
          <h2 className="text-base font-bold text-slate-900 dark:text-white">{t('error.title')}</h2>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            {t('error.body')}
          </p>
          <p className="text-xs font-mono text-slate-500 dark:text-slate-500 break-words">{this.state.error.message}</p>
        </div>
        <div className="flex items-center justify-center gap-3">
          <button
            type="button"
            onClick={() => this.setState({ error: null })}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-semibold cursor-pointer"
          >
            <RotateCcw className="w-4 h-4" />
            {t('error.retry')}
          </button>
          {this.props.onGoHome && (
            <button
              type="button"
              onClick={this.props.onGoHome}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-sm font-semibold cursor-pointer"
            >
              <Home className="w-4 h-4" />
              {t('error.home')}
            </button>
          )}
        </div>
      </div>
    );
  }
}
