import React from 'react';
import { WifiOff } from 'lucide-react';
import { useOnlineStatus } from '../hooks/useOnlineStatus';

export const OfflineIndicator: React.FC = () => {
  const isOnline = useOnlineStatus();

  if (isOnline) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="mb-3 rounded-xl bg-[var(--accent-ochre-bg)] border border-[var(--accent-ochre)]/40 px-3.5 py-2 flex items-center gap-2.5 text-sm text-[var(--text-primary)]"
    >
      <WifiOff className="w-4 h-4 text-[var(--accent-ochre)] shrink-0" />
      <span className="leading-snug">
        <strong className="font-bold">You&apos;re offline.</strong> Changes are
        saved locally and will sync automatically when you reconnect.
      </span>
    </div>
  );
};
