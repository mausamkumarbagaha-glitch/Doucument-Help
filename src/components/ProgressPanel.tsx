import React from 'react';
import { Loader2, XCircle } from 'lucide-react';

interface ProgressPanelProps {
  progress: number;
  statusLabel: string;
  onCancel?: () => void;
}

export const ProgressPanel: React.FC<ProgressPanelProps> = ({
  progress,
  statusLabel,
  onCancel,
}) => {
  const clamped = Math.max(0, Math.min(100, Math.round(progress)));
  return (
    <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3">
      <div className="flex items-center justify-between gap-4">
        <div className="flex items-center gap-2.5 text-sm font-medium text-slate-900 dark:text-white">
          <Loader2 className="w-4 h-4 animate-spin text-blue-600 dark:text-blue-400 shrink-0" />
          <span>{statusLabel}</span>
        </div>
        <div className="flex items-center gap-3">
          <span className="font-mono text-xs font-medium tabular-nums text-slate-600 dark:text-slate-300">
            {clamped}%
          </span>
          {onCancel && (
            <button
              type="button"
              onClick={onCancel}
              className="inline-flex items-center gap-1 text-xs font-medium text-rose-600 dark:text-rose-400 hover:underline cursor-pointer"
            >
              <XCircle className="w-3.5 h-3.5" />
              Cancel
            </button>
          )}
        </div>
      </div>
      <div className="h-2 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
        <div
          className="h-full rounded-full bg-blue-600 transition-all duration-200"
          style={{ width: `${Math.max(4, clamped)}%` }}
        />
      </div>
    </div>
  );
};
