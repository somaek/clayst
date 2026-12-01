import React, { useState } from 'react';
import {
  Download,
  Smartphone,
  Share,
  PlusSquare,
  CheckCircle2,
  X,
} from 'lucide-react';
import { PWAInstallState } from '../hooks/usePWAInstall';

interface IOSInstallModalProps {
  isOpen: boolean;
  onClose: () => void;
}

const IOSInstallModal: React.FC<IOSInstallModalProps> = ({
  isOpen,
  onClose,
}) => {
  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="ios-install-title"
    >
      <div className="max-w-sm w-full rounded-2xl bg-[var(--bg-card)] border border-[var(--border-subtle)] p-5 shadow-xl space-y-4">
        <div className="flex items-start justify-between gap-2.5">
          <div className="flex items-center gap-2.5">
            <img
              src="/pwa-192x192.png"
              alt="Clay St app icon"
              className="w-10 h-10 rounded-xl border border-[var(--border-subtle)] shrink-0"
            />
            <div>
              <h3
                id="ios-install-title"
                className="text-lg font-display font-semibold text-[var(--text-primary)] leading-tight"
              >
                Install Clay St
              </h3>
              <p className="text-sm text-[var(--text-secondary)]">
                Add to your iPhone or iPad Home Screen
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close instructions"
            className="min-h-[36px] min-w-[36px] rounded-xl flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <ol className="space-y-2 text-[15px] text-[var(--text-primary)]">
          <li className="flex items-start gap-2.5 rounded-xl bg-[var(--bg-container)] border border-[var(--border-subtle)] p-2.5">
            <span className="w-6 h-6 rounded-lg bg-[var(--bg-card)] text-[var(--accent-terracotta)] font-display font-bold text-sm flex items-center justify-center shrink-0 mt-0.5">
              1
            </span>
            <span className="leading-snug">
              Tap the{' '}
              <span className="inline-flex items-center gap-1 font-bold text-[var(--accent-terracotta)]">
                <Share className="w-4 h-4 inline" /> Share
              </span>{' '}
              button in Safari&apos;s toolbar.
            </span>
          </li>
          <li className="flex items-start gap-2.5 rounded-xl bg-[var(--bg-container)] border border-[var(--border-subtle)] p-2.5">
            <span className="w-6 h-6 rounded-lg bg-[var(--bg-card)] text-[var(--accent-terracotta)] font-display font-bold text-sm flex items-center justify-center shrink-0 mt-0.5">
              2
            </span>
            <span className="leading-snug">
              Scroll down and tap{' '}
              <span className="inline-flex items-center gap-1 font-bold text-[var(--text-primary)]">
                <PlusSquare className="w-4 h-4 inline text-[var(--accent-sage)]" />{' '}
                Add to Home Screen
              </span>
              .
            </span>
          </li>
          <li className="flex items-start gap-2.5 rounded-xl bg-[var(--bg-container)] border border-[var(--border-subtle)] p-2.5">
            <span className="w-6 h-6 rounded-lg bg-[var(--bg-card)] text-[var(--accent-terracotta)] font-display font-bold text-sm flex items-center justify-center shrink-0 mt-0.5">
              3
            </span>
            <span className="leading-snug">
              Tap <strong className="font-bold">Add</strong> in the top-right
              corner to launch Clay St like a native app.
            </span>
          </li>
        </ol>

        <button
          type="button"
          onClick={onClose}
          className="w-full min-h-[44px] px-4 py-2 rounded-xl bg-[var(--accent-terracotta)] text-white dark:text-[#181412] text-[15px] font-bold hover:opacity-95 transition-opacity cursor-pointer"
        >
          Got it
        </button>
      </div>
    </div>
  );
};

function useInstallAction(pwa: PWAInstallState, onInstalled?: () => void) {
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  const handleInstallClick = async () => {
    if (pwa.canInstall) {
      const accepted = await pwa.triggerInstall();
      if (accepted) {
        onInstalled?.();
      }
    } else if (pwa.isIOS) {
      setShowIOSGuide(true);
    }
  };

  return { showIOSGuide, setShowIOSGuide, handleInstallClick };
}

interface PWAInstallBannerProps {
  pwa: PWAInstallState;
  onInstalled?: () => void;
}

export const PWAInstallBanner: React.FC<PWAInstallBannerProps> = ({
  pwa,
  onInstalled,
}) => {
  const { showIOSGuide, setShowIOSGuide, handleInstallClick } =
    useInstallAction(pwa, onInstalled);

  if (pwa.isInstalled || pwa.isBannerDismissed) return null;
  if (!pwa.canInstall && !pwa.isIOS) return null;

  return (
    <>
      <div className="md:hidden mb-3 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-subtle)] px-3 py-2 shadow-xs flex items-center justify-between gap-2">
        <div className="flex items-center gap-2.5 min-w-0">
          <img
            src="/pwa-192x192.png"
            alt="Clay St icon"
            className="w-9 h-9 rounded-xl border border-[var(--border-subtle)] shrink-0"
          />
          <div className="min-w-0">
            <div className="text-[15px] font-display font-bold text-[var(--text-primary)] truncate leading-tight">
              Install Clay St
            </div>
            <div className="text-sm text-[var(--text-secondary)] truncate leading-tight">
              Add to Home Screen
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => void handleInstallClick()}
            className="min-h-[40px] px-3 py-1.5 rounded-xl bg-[var(--accent-terracotta)] text-white dark:text-[#181412] text-sm font-bold inline-flex items-center gap-1.5 hover:opacity-95 transition-opacity cursor-pointer whitespace-nowrap"
          >
            <Download className="w-4 h-4" />
            Install
          </button>
          <button
            type="button"
            onClick={pwa.dismissBanner}
            aria-label="Dismiss install banner"
            className="min-h-[40px] min-w-[36px] rounded-xl flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-container)] transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      <IOSInstallModal
        isOpen={showIOSGuide}
        onClose={() => setShowIOSGuide(false)}
      />
    </>
  );
};

interface PWAInstallCardProps {
  pwa: PWAInstallState;
  onInstalled?: () => void;
}

export const PWAInstallCard: React.FC<PWAInstallCardProps> = ({
  pwa,
  onInstalled,
}) => {
  const { showIOSGuide, setShowIOSGuide, handleInstallClick } =
    useInstallAction(pwa, onInstalled);

  return (
    <>
      <div className="rounded-2xl bg-[var(--bg-card)] border border-[var(--border-subtle)] p-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <img
              src="/pwa-192x192.png"
              alt="Clay St app icon"
              className="w-11 h-11 rounded-xl border border-[var(--border-subtle)] shrink-0"
            />
            <div>
              <div className="flex items-center gap-2">
                <Smartphone className="w-4 h-4 text-[var(--accent-terracotta)] shrink-0" />
                <h2 className="text-lg font-display font-semibold text-[var(--text-primary)] leading-tight">
                  Install Clay St App
                </h2>
              </div>
              {pwa.isInstalled ? (
                <p className="text-sm text-[var(--accent-sage)] font-bold mt-1 inline-flex items-center gap-1.5">
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  Installed and running in standalone app mode on this device.
                </p>
              ) : pwa.canInstall ? (
                <p className="text-sm text-[var(--text-secondary)] mt-1 leading-snug">
                  Install Clay St to your home screen for one-tap access, a
                  full-screen warm cream window, and seamless offline task
                  syncing.
                </p>
              ) : pwa.isIOS ? (
                <p className="text-sm text-[var(--text-secondary)] mt-1 leading-snug">
                  Add Clay St to your iPhone or iPad home screen from Safari for
                  a full-screen app experience and offline task access.
                </p>
              ) : (
                <p className="text-sm text-[var(--text-secondary)] mt-1 leading-snug">
                  Open Clay St in mobile Chrome or Safari and use your browser
                  menu (<strong className="font-semibold">Install app</strong>{' '}
                  or <strong className="font-semibold">Add to Home screen</strong>
                  ) to install it on your device.
                </p>
              )}
            </div>
          </div>

          {!pwa.isInstalled && (pwa.canInstall || pwa.isIOS) && (
            <button
              type="button"
              onClick={() => void handleInstallClick()}
              className="min-h-[42px] px-4 py-2 rounded-xl bg-[var(--accent-terracotta)] text-white dark:text-[#181412] text-sm font-bold inline-flex items-center justify-center gap-2 hover:opacity-95 transition-opacity cursor-pointer whitespace-nowrap shrink-0"
            >
              <Download className="w-4 h-4" />
              {pwa.isIOS ? 'How to Install' : 'Install Clay St'}
            </button>
          )}
        </div>
      </div>

      <IOSInstallModal
        isOpen={showIOSGuide}
        onClose={() => setShowIOSGuide(false)}
      />
    </>
  );
};
