import React from 'react';
import { AlertTriangle, RefreshCw, KeyRound, ExternalLink, X } from 'lucide-react';
import { WorkspaceErrorInfo } from '../types';

interface WorkspaceErrorBannerProps {
  error: WorkspaceErrorInfo | null;
  onRetry: () => void;
  onReconnectScopes: () => void;
  onDismiss: () => void;
}

export const WorkspaceErrorBanner: React.FC<WorkspaceErrorBannerProps> = ({
  error,
  onRetry,
  onReconnectScopes,
  onDismiss,
}) => {
  if (!error) return null;

  const isScopeIssue =
    error.reason === 'insufficient_scopes' || error.reason === 'auth_expired';
  const isApiDisabled = error.reason === 'api_disabled';

  return (
    <div
      role="alert"
      className="mb-3.5 rounded-2xl bg-[var(--accent-ochre-bg)] border border-[var(--accent-ochre-border)] p-3.5 text-[var(--text-primary)]"
    >
      <div className="flex items-start justify-between gap-2.5">
        <div className="flex items-start gap-2.5">
          <div className="w-9 h-9 rounded-xl bg-[var(--bg-card)] border border-[var(--border-subtle)] flex items-center justify-center text-[var(--accent-terracotta)] shrink-0 mt-0.5">
            <AlertTriangle className="w-5 h-5" />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
              <h4 className="font-display font-semibold text-base">
                {error.title}
              </h4>
              <span className="text-sm text-[var(--text-secondary)] tabular-nums">
                · HTTP {error.status} ·{' '}
                {isApiDisabled
                  ? 'Google Cloud API Disabled'
                  : isScopeIssue
                  ? 'Missing Scope Consent / Token'
                  : 'Permission Check'}
              </span>
            </div>
            <p className="text-[15px] text-[var(--text-secondary)] mt-1 leading-snug">
              {error.message}
            </p>

            <div className="flex flex-wrap items-center gap-2 mt-2.5">
              <button
                type="button"
                onClick={onRetry}
                className="min-h-[40px] px-3.5 py-1.5 rounded-xl bg-[var(--accent-terracotta)] text-white dark:text-[#181412] text-sm font-bold inline-flex items-center gap-1.5 hover:opacity-95 transition-opacity cursor-pointer whitespace-nowrap"
              >
                <RefreshCw className="w-4 h-4" />
                Retry Now
              </button>

              {isScopeIssue && (
                <button
                  type="button"
                  onClick={onReconnectScopes}
                  className="min-h-[40px] px-3.5 py-1.5 rounded-xl bg-[var(--bg-card)] border border-[var(--border-subtle)] text-[var(--text-primary)] text-sm font-bold inline-flex items-center gap-1.5 hover:bg-[var(--bg-container)] transition-colors cursor-pointer whitespace-nowrap"
                >
                  <KeyRound className="w-4 h-4" />
                  Reconnect &amp; Grant Scopes
                </button>
              )}

              {isApiDisabled && error.activationUrl && (
                <a
                  href={error.activationUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="min-h-[40px] px-3.5 py-1.5 rounded-xl bg-[var(--bg-card)] border border-[var(--border-subtle)] text-[var(--text-primary)] text-sm font-bold inline-flex items-center gap-1.5 hover:bg-[var(--bg-container)] transition-colors whitespace-nowrap"
                >
                  <ExternalLink className="w-4 h-4" />
                  Enable API in Cloud Console
                </a>
              )}
            </div>
          </div>
        </div>

        <button
          type="button"
          onClick={onDismiss}
          aria-label="Dismiss error banner"
          className="min-h-[36px] min-w-[36px] rounded-xl flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-card)] transition-colors cursor-pointer shrink-0"
        >
          <X className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
};
