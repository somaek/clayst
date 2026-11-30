import React from 'react';
import { AlertTriangle, RefreshCw, LogOut } from 'lucide-react';
import { logout } from '../firebase';

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
  parsedFirestoreError: Record<string, any> | null;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = {
      hasError: false,
      errorMessage: '',
      parsedFirestoreError: null,
    };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    let parsed: Record<string, any> | null = null;
    try {
      const candidate = JSON.parse(error.message);
      if (candidate && candidate.operationType) {
        parsed = candidate;
      }
    } catch {
      // standard error message
    }
    return {
      hasError: true,
      errorMessage: error.message || 'An unexpected error occurred.',
      parsedFirestoreError: parsed,
    };
  }

  componentDidCatch(error: Error, errorInfo: React.ErrorInfo) {
    console.error('Clay St ErrorBoundary caught error:', error, errorInfo);
  }

  handleReload = () => {
    window.location.reload();
  };

  handleSignOut = async () => {
    try {
      await logout();
      window.location.reload();
    } catch {
      window.location.reload();
    }
  };

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    const { parsedFirestoreError, errorMessage } = this.state;

    return (
      <div className="min-h-screen flex items-center justify-center p-6 bg-[var(--bg-canvas)] text-[var(--text-primary)]">
        <div className="max-w-lg w-full rounded-3xl bg-[var(--bg-card)] border border-[var(--border-subtle)] p-8 shadow-sm">
          <div className="w-12 h-12 rounded-2xl bg-[var(--bg-container)] flex items-center justify-center text-[var(--accent-terracotta)] mb-4">
            <AlertTriangle className="w-6 h-6" />
          </div>
          <h1 className="text-2xl font-display font-semibold mb-2">
            Something interrupted Clay St
          </h1>
          <p className="text-sm text-[var(--text-secondary)] mb-5 leading-relaxed">
            {parsedFirestoreError
              ? `Firestore rejected a ${parsedFirestoreError.operationType} request on "${parsedFirestoreError.path}". Only the two verified household email addresses can read or write household data.`
              : errorMessage}
          </p>

          {parsedFirestoreError && (
            <div className="rounded-2xl bg-[var(--bg-container)] p-4 text-xs font-mono text-[var(--text-secondary)] mb-6 overflow-x-auto">
              <div>Signed-in Email: {parsedFirestoreError.authInfo?.email || 'None'}</div>
              <div>Email Verified: {String(parsedFirestoreError.authInfo?.emailVerified ?? false)}</div>
              <div>Operation: {parsedFirestoreError.operationType}</div>
              <div>Path: {parsedFirestoreError.path}</div>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={this.handleReload}
              className="min-h-[44px] px-5 py-2.5 rounded-xl bg-[var(--accent-terracotta)] text-white dark:text-[#181412] font-semibold text-sm inline-flex items-center gap-2 hover:opacity-95 transition-opacity cursor-pointer"
            >
              <RefreshCw className="w-4 h-4" />
              Reload App
            </button>
            <button
              type="button"
              onClick={this.handleSignOut}
              className="min-h-[44px] px-5 py-2.5 rounded-xl bg-[var(--bg-container)] text-[var(--text-primary)] font-semibold text-sm inline-flex items-center gap-2 hover:opacity-90 transition-opacity cursor-pointer"
            >
              <LogOut className="w-4 h-4" />
              Sign Out
            </button>
          </div>
        </div>
      </div>
    );
  }
}
