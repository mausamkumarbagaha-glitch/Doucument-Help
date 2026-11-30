import React, { useState } from 'react';
import {
  AlertTriangle,
  Archive,
  CheckCircle2,
  Copy,
  Download,
  FileText,
  RotateCcw,
} from 'lucide-react';
import type { ProcessingReport } from '../types/platform';
import { downloadAllAsZip, downloadBlob, formatBytes } from '../utils/fileUtils';

interface ResultDownloadPanelProps {
  report: ProcessingReport;
  onReset: () => void;
  zipName?: string;
}

export const ResultDownloadPanel: React.FC<ResultDownloadPanelProps> = ({
  report,
  onReset,
  zipName = 'documaster_outputs.zip',
}) => {
  const [copied, setCopied] = useState(false);
  const [zipping, setZipping] = useState(false);

  const handleZip = async () => {
    setZipping(true);
    try {
      await downloadAllAsZip(report.outputs, zipName);
    } finally {
      setZipping(false);
    }
  };

  const handleCopyText = async (text: string) => {
    await navigator.clipboard.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div className="rounded-xl border border-emerald-200 dark:border-emerald-900/60 bg-white dark:bg-slate-900 overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-4 px-5 py-4 border-b border-slate-200 dark:border-slate-800 bg-emerald-50/60 dark:bg-emerald-950/20">
        <div className="flex items-center gap-2.5">
          <CheckCircle2 className="w-5 h-5 text-emerald-600 dark:text-emerald-400 shrink-0" />
          <div>
            <h3 className="font-display text-sm font-semibold text-slate-950 dark:text-white">
              Processing Complete — Output Verified
            </h3>
            <p className="text-xs text-slate-600 dark:text-slate-400 tabular-nums">
              {report.outputs.length} {report.outputs.length === 1 ? 'file' : 'files'} ready for download
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2.5">
          {report.outputs.length > 1 && (
            <button
              type="button"
              onClick={handleZip}
              disabled={zipping}
              className="inline-flex items-center gap-2 rounded-lg bg-blue-700 hover:bg-blue-800 px-4 py-2 text-sm font-medium text-white transition-colors whitespace-nowrap cursor-pointer disabled:opacity-60"
            >
              <Archive className="w-4 h-4" />
              {zipping ? 'Creating ZIP...' : 'Download All (ZIP)'}
            </button>
          )}
          <button
            type="button"
            onClick={onReset}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3.5 py-2 text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 transition-colors whitespace-nowrap cursor-pointer"
          >
            <RotateCcw className="w-4 h-4" />
            New Task
          </button>
        </div>
      </div>

      {/* Metrics strip */}
      {report.stats && report.stats.length > 0 && (
        <div className="grid grid-cols-2 sm:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-slate-200 dark:divide-slate-800 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/60">
          {report.stats.map((s) => (
            <div key={s.label} className="px-5 py-3">
              <p className="text-xs text-slate-500 dark:text-slate-400">{s.label}</p>
              <p className="mt-0.5 font-mono text-sm font-semibold text-slate-900 dark:text-white tabular-nums">
                {s.value}
              </p>
            </div>
          ))}
        </div>
      )}

      {/* Honest warnings / fidelity notes */}
      {report.warnings && report.warnings.length > 0 && (
        <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 bg-amber-50/70 dark:bg-amber-950/20 space-y-1.5">
          {report.warnings.map((w, i) => (
            <div key={i} className="flex items-start gap-2.5 text-xs text-amber-900 dark:text-amber-200">
              <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
              <span>{w}</span>
            </div>
          ))}
        </div>
      )}

      {/* Output files list / visual previews */}
      <div className="p-5 space-y-4">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {report.outputs.map((item) => (
            <div
              key={item.id}
              className="flex items-center justify-between gap-3 rounded-lg border border-slate-200 dark:border-slate-800 p-3 bg-slate-50/50 dark:bg-slate-950/40"
            >
              <div className="flex items-center gap-3 min-w-0">
                {item.previewUrl ? (
                  <img
                    src={item.previewUrl}
                    alt={item.name}
                    className="w-12 h-12 rounded-md object-cover border border-slate-200 dark:border-slate-700 shrink-0 bg-white"
                  />
                ) : (
                  <div className="w-12 h-12 rounded-md bg-blue-50 dark:bg-blue-950/40 flex items-center justify-center text-blue-700 dark:text-blue-400 shrink-0">
                    <FileText className="w-5 h-5" />
                  </div>
                )}
                <div className="min-w-0">
                  <p className="text-sm font-medium text-slate-900 dark:text-white truncate">
                    {item.name}
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                    {formatBytes(item.size)}
                    {item.meta
                      ? ` · ${Object.values(item.meta).slice(0, 2).join(' · ')}`
                      : ''}
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={() => downloadBlob(item.blob, item.name)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 dark:bg-blue-600 hover:bg-slate-800 dark:hover:bg-blue-500 px-3.5 py-2 text-xs font-medium text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                Download
              </button>
            </div>
          ))}
        </div>

        {/* Text preview when available */}
        {report.outputs[0]?.previewText && (
          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 overflow-hidden">
            <div className="flex items-center justify-between px-3.5 py-2 border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
              <span>Output Preview</span>
              <button
                type="button"
                onClick={() => handleCopyText(report.outputs[0].previewText!)}
                className="inline-flex items-center gap-1 font-medium text-blue-700 dark:text-blue-400 hover:underline cursor-pointer"
              >
                <Copy className="w-3.5 h-3.5" />
                {copied ? 'Copied' : 'Copy text'}
              </button>
            </div>
            <pre className="p-4 text-xs font-mono text-slate-700 dark:text-slate-300 overflow-x-auto max-h-64 whitespace-pre-wrap">
              {report.outputs[0].previewText}
            </pre>
          </div>
        )}
      </div>
    </div>
  );
};
