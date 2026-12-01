import React from 'react';
import { AlertCircle } from 'lucide-react';

interface ConfirmDialogProps {
  isOpen: boolean;
  title: string;
  description: string;
  confirmLabel?: string;
  cancelLabel?: string;
  isDestructive?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

export const ConfirmDialog: React.FC<ConfirmDialogProps> = ({
  isOpen,
  title,
  description,
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  isDestructive = false,
  onConfirm,
  onCancel,
}) => {
  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="confirm-dialog-title"
    >
      <div className="max-w-md w-full rounded-2xl bg-[var(--bg-card)] border border-[var(--border-subtle)] p-5 shadow-xl">
        <div className="flex items-start gap-3 mb-3.5">
          <div className="w-9 h-9 rounded-xl bg-[var(--bg-container)] flex items-center justify-center text-[var(--accent-terracotta)] shrink-0">
            <AlertCircle className="w-5 h-5" />
          </div>
          <div>
            <h3
              id="confirm-dialog-title"
              className="text-lg font-display font-semibold text-[var(--text-primary)] leading-snug"
            >
              {title}
            </h3>
            <p className="text-[15px] text-[var(--text-secondary)] mt-1 leading-snug">
              {description}
            </p>
          </div>
        </div>

        <div className="flex items-center justify-end gap-2.5 mt-4">
          <button
            type="button"
            onClick={onCancel}
            className="min-h-[42px] px-4 py-2 rounded-xl bg-[var(--bg-container)] text-[var(--text-primary)] text-[15px] font-bold hover:opacity-90 transition-opacity cursor-pointer whitespace-nowrap"
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            onClick={onConfirm}
            className={`min-h-[42px] px-5 py-2 rounded-xl text-[15px] font-bold transition-opacity cursor-pointer whitespace-nowrap ${
              isDestructive
                ? 'bg-[#B93829] text-white hover:opacity-95'
                : 'bg-[var(--accent-terracotta)] text-white dark:text-[#181412] hover:opacity-95'
            }`}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
};
