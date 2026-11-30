import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  ChevronLeft,
  ChevronRight,
  Lock,
  Play,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  Unlock,
} from 'lucide-react';
import { ProgressPanel } from '../../components/ProgressPanel';
import { ResultDownloadPanel } from '../../components/ResultDownloadPanel';
import { UniversalUploader } from '../../components/UniversalUploader';
import { usePlatform } from '../../context/PlatformContext';
import {
  inspectPdfFile,
  loadPdfJsDocument,
  permanentlyRedactPdf,
  renderPdfPageToCanvas,
  scrubPdfMetadata,
  type PdfDocumentSummary,
  type RedactionBox,
} from '../../services/pdfService';
import type { OutputFileResult, ProcessingReport, ToolDefinition } from '../../types/platform';
import { formatBytes, reportTelemetry, stripExt } from '../../utils/fileUtils';

export const PdfOptimizeAndSecurityWorkspace: React.FC<{ tool: ToolDefinition }> = ({ tool }) => {
  const { authToken } = usePlatform();
  const [files, setFiles] = useState<File[]>([]);

  // Optimize state
  const [preset, setPreset] = useState<'low' | 'recommended' | 'high' | 'custom'>('recommended');
  const [customDpi, setCustomDpi] = useState(120);
  const [bwMode, setBwMode] = useState<'grayscale' | 'monochrome'>('grayscale');

  // Security protect/unlock state
  const [userPassword, setUserPassword] = useState('');
  const [ownerPassword, setOwnerPassword] = useState('');
  const [allowPrinting, setAllowPrinting] = useState(true);
  const [allowCopying, setAllowCopying] = useState(false);
  const [allowEditing, setAllowEditing] = useState(false);
  const [unlockPassword, setUnlockPassword] = useState('');

  // Verify inspector state
  const [summary, setSummary] = useState<PdfDocumentSummary | null>(null);

  // Interactive permanent redaction canvas state
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [redactPage, setRedactPage] = useState(1);
  const [redactTotalPages, setRedactTotalPages] = useState(0);
  const [redactions, setRedactions] = useState<RedactionBox[]>([]);
  const [drawStart, setDrawStart] = useState<{ x: number; y: number } | null>(null);
  const [drawCurrent, setDrawCurrent] = useState<{ x: number; y: number } | null>(null);

  const [processing, setProcessing] = useState(false);
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [report, setReport] = useState<ProcessingReport | null>(null);

  useEffect(() => {
    setFiles([]);
    setReport(null);
    setError(null);
    setSummary(null);
    setRedactions([]);
    setRedactPage(1);
    setRedactTotalPages(0);
  }, [tool.id]);

  // Render live page for visual permanent redaction
  useEffect(() => {
    let cancelled = false;
    if (tool.id !== 'redact-pdf' || files.length === 0) return;
    (async () => {
      try {
        const ab = await files[0].arrayBuffer();
        const doc = await loadPdfJsDocument(ab);
        if (cancelled) return;
        setRedactTotalPages(doc.numPages);
        const target = Math.min(Math.max(1, redactPage), doc.numPages);
        const rendered = await renderPdfPageToCanvas(doc, target, 1.3);
        if (cancelled || !canvasRef.current) return;
        const c = canvasRef.current;
        c.width = rendered.width;
        c.height = rendered.height;
        const ctx = c.getContext('2d')!;
        ctx.drawImage(rendered, 0, 0);
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Unable to render PDF for redaction.');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [tool.id, files, redactPage]);

  const handleCanvasPointerDown = (e: React.MouseEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = (e.clientX - rect.left) / rect.width;
    const y = (e.clientY - rect.top) / rect.height;
    setDrawStart({ x, y });
    setDrawCurrent({ x, y });
  };

  const handleCanvasPointerMove = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!drawStart) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const x = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const y = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
    setDrawCurrent({ x, y });
  };

  const handleCanvasPointerUp = () => {
    if (drawStart && drawCurrent) {
      const xRatio = Math.min(drawStart.x, drawCurrent.x);
      const yRatio = Math.min(drawStart.y, drawCurrent.y);
      const wRatio = Math.abs(drawCurrent.x - drawStart.x);
      const hRatio = Math.abs(drawCurrent.y - drawStart.y);
      if (wRatio > 0.01 && hRatio > 0.008) {
        setRedactions((prev) => [
          ...prev,
          { id: `red_${Date.now()}`, pageNumber: redactPage, xRatio, yRatio, wRatio, hRatio },
        ]);
      }
    }
    setDrawStart(null);
    setDrawCurrent(null);
  };

  const handleRun = async () => {
    if (files.length === 0) {
      setError('Please upload a PDF file first.');
      return;
    }
    setProcessing(true);
    setProgress(15);
    setError(null);
    setReport(null);
    setSummary(null);
    const started = Date.now();

    try {
      if (tool.id === 'remove-pdf-metadata') {
        const res = await scrubPdfMetadata(files[0]);
        setProgress(100);
        setReport(res);
      } else if (tool.id === 'verify-pdf-security') {
        const info = await inspectPdfFile(files[0], unlockPassword || undefined);
        setProgress(100);
        setSummary(info);
      } else if (tool.id === 'redact-pdf') {
        const res = await permanentlyRedactPdf(files[0], redactions, setProgress);
        setReport(res);
      } else if (tool.id === 'compress-pdf' || tool.id === 'grayscale-pdf' || tool.id === 'linearize-pdf') {
        const outputs: OutputFileResult[] = [];
        const warnings: string[] = [];
        let totalOrig = 0;
        let totalOut = 0;

        for (let i = 0; i < files.length; i++) {
          const file = files[i];
          const fd = new FormData();
          fd.append('file', file);
          fd.append('preset', preset);
          if (preset === 'custom') fd.append('customDpi', String(customDpi));
          if (tool.id === 'grayscale-pdf') {
            fd.append('grayscale', 'true');
            if (bwMode === 'monochrome') fd.append('monochrome', 'true');
          }
          if (tool.id === 'linearize-pdf') fd.append('linearize', 'true');

          const headers: Record<string, string> = {};
          if (authToken) headers.Authorization = `Bearer ${authToken}`;
          const resp = await fetch('/api/pdf/compress', { method: 'POST', headers, body: fd });
          if (!resp.ok) {
            const err = await resp.json().catch(() => ({ error: 'PDF optimization failed.' }));
            throw new Error(err.error || 'PDF optimization failed.');
          }
          const blob = await resp.blob();
          if (!blob || blob.size === 0) {
            throw new Error('Server returned an empty output PDF.');
          }
          const warnHeader = resp.headers.get('X-Processing-Warning');
          if (warnHeader) warnings.push(decodeURIComponent(warnHeader));

          totalOrig += file.size;
          totalOut += blob.size;
          const suffix =
            tool.id === 'grayscale-pdf'
              ? '_grayscale'
              : tool.id === 'linearize-pdf'
              ? '_web'
              : '_compressed';
          outputs.push({
            id: `${file.name}_${i}`,
            name: `${stripExt(file.name)}${suffix}.pdf`,
            blob,
            mimeType: 'application/pdf',
            size: blob.size,
            meta: {
              Original: formatBytes(file.size),
              Output: formatBytes(blob.size),
            },
          });
          setProgress(Math.round(((i + 1) / files.length) * 100));
        }

        const savedBytes = Math.max(0, totalOrig - totalOut);
        const pctReduction = totalOrig > 0 ? ((totalOrig - totalOut) / totalOrig) * 100 : 0;

        setReport({
          outputs,
          warnings: Array.from(new Set(warnings)),
          stats: [
            { label: 'Original Size', value: formatBytes(totalOrig) },
            { label: 'Output Size', value: formatBytes(totalOut) },
            { label: 'Saved Space', value: formatBytes(savedBytes) },
            { label: 'Reduction', value: `${pctReduction >= 0 ? pctReduction.toFixed(1) : '0.0'}%` },
          ],
        });
      } else if (tool.id === 'protect-pdf') {
        if (!userPassword.trim() || userPassword.trim().length < 3) {
          throw new Error('Enter a document open password (minimum 3 characters).');
        }
        const fd = new FormData();
        fd.append('file', files[0]);
        fd.append('userPassword', userPassword.trim());
        if (ownerPassword.trim()) fd.append('ownerPassword', ownerPassword.trim());
        fd.append('allowPrinting', String(allowPrinting));
        fd.append('allowCopying', String(allowCopying));
        fd.append('allowEditing', String(allowEditing));

        const resp = await fetch('/api/pdf/protect', { method: 'POST', body: fd });
        if (!resp.ok) {
          const err = await resp.json().catch(() => ({ error: 'Encryption failed.' }));
          throw new Error(err.error || 'Encryption failed.');
        }
        const blob = await resp.blob();
        setProgress(100);
        setReport({
          outputs: [
            {
              id: 'protected_pdf',
              name: `${stripExt(files[0].name)}_protected.pdf`,
              blob,
              mimeType: 'application/pdf',
              size: blob.size,
            },
          ],
          stats: [
            { label: 'Encryption', value: '128-bit RC4/PDF Standard' },
            { label: 'Printing', value: allowPrinting ? 'Allowed' : 'Restricted' },
            { label: 'Copying', value: allowCopying ? 'Allowed' : 'Restricted' },
            { label: 'Editing', value: allowEditing ? 'Allowed' : 'Restricted' },
          ],
        });
      } else if (tool.id === 'unlock-pdf') {
        if (!unlockPassword) {
          throw new Error('Enter the authorized password for this PDF.');
        }
        const fd = new FormData();
        fd.append('file', files[0]);
        fd.append('password', unlockPassword);
        const resp = await fetch('/api/pdf/unlock', { method: 'POST', body: fd });
        if (!resp.ok) {
          const err = await resp.json().catch(() => ({ error: 'Unlock failed.' }));
          throw new Error(err.error || 'Unlock failed.');
        }
        const blob = await resp.blob();
        setProgress(100);
        setReport({
          outputs: [
            {
              id: 'unlocked_pdf',
              name: `${stripExt(files[0].name)}_unlocked.pdf`,
              blob,
              mimeType: 'application/pdf',
              size: blob.size,
            },
          ],
          stats: [{ label: 'Protection Status', value: 'Password Removed' }],
        });
      }

      void reportTelemetry(
        {
          toolId: tool.id,
          toolName: tool.name,
          fileName: files[0].name,
          success: true,
          durationMs: Date.now() - started,
        },
        authToken
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Processing failed.';
      setError(msg);
      void reportTelemetry(
        { toolId: tool.id, toolName: tool.name, success: false, durationMs: Date.now() - started, errorMessage: msg },
        authToken
      );
    } finally {
      setProcessing(false);
    }
  };

  const currentPageBoxes = redactions.filter((r) => r.pageNumber === redactPage);

  return (
    <div className="space-y-6">
      <UniversalUploader
        accept=".pdf,application/pdf"
        acceptLabel="PDF Documents (.pdf)"
        multiple={tool.id === 'compress-pdf'}
        files={files}
        onFilesChange={(next) => {
          setFiles(next);
          setReport(null);
          setSummary(null);
          setRedactions([]);
        }}
      />

      {/* Compress options */}
      {tool.id === 'compress-pdf' && files.length > 0 && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 p-5 space-y-4">
          <h3 className="font-display text-sm font-semibold text-slate-950 dark:text-white">
            Compression Strength
          </h3>
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
            {(
              [
                ['low', 'Low Compression', '300 DPI · Highest visual quality'],
                ['recommended', 'Recommended', '150 DPI · Balanced size & clarity'],
                ['high', 'High Compression', '72 DPI · Smallest web size'],
                ['custom', 'Custom DPI', 'Choose target image DPI'],
              ] as const
            ).map(([key, title, sub]) => (
              <button
                key={key}
                type="button"
                onClick={() => setPreset(key)}
                className={`rounded-xl border p-3.5 text-left transition-colors cursor-pointer ${
                  preset === key
                    ? 'border-blue-600 bg-blue-50/70 dark:bg-blue-950/40'
                    : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900'
                }`}
              >
                <p className="text-sm font-semibold text-slate-900 dark:text-white">{title}</p>
                <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">{sub}</p>
              </button>
            ))}
          </div>

          {preset === 'custom' && (
            <div className="max-w-xs">
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Image Downsampling Target (DPI: 50–300)
              </label>
              <input
                type="number"
                min={50}
                max={300}
                value={customDpi}
                onChange={(e) => setCustomDpi(Number(e.target.value))}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm font-mono"
              />
            </div>
          )}

          <button
            type="button"
            onClick={handleRun}
            disabled={processing}
            className="inline-flex items-center gap-2 rounded-lg bg-blue-700 hover:bg-blue-800 px-5 py-2.5 text-sm font-semibold text-white cursor-pointer"
          >
            <Play className="w-4 h-4" />
            Compress {files.length > 1 ? `${files.length} PDFs` : 'PDF'}
          </button>
        </div>
      )}

      {/* Grayscale / Linearize / Scrub Metadata */}
      {(tool.id === 'grayscale-pdf' || tool.id === 'linearize-pdf' || tool.id === 'remove-pdf-metadata') &&
        files.length > 0 && (
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 p-5 flex flex-wrap items-center justify-between gap-4">
            {tool.id === 'grayscale-pdf' ? (
              <div className="flex gap-2">
                {(['grayscale', 'monochrome'] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setBwMode(m)}
                    className={`px-3.5 py-2 rounded-lg text-xs font-semibold cursor-pointer ${
                      bwMode === m
                        ? 'bg-slate-900 dark:bg-blue-600 text-white'
                        : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300'
                    }`}
                  >
                    {m === 'grayscale' ? 'Grayscale PDF' : 'Black & White Print'}
                  </button>
                ))}
              </div>
            ) : (
              <p className="text-sm text-slate-600 dark:text-slate-400">
                {tool.id === 'remove-pdf-metadata'
                  ? 'Clears Author, Title, Subject, Keywords, Creator, and Producer metadata locally.'
                  : 'Rewrites PDF cross-reference tables with Fast Web View linearization enabled.'}
              </p>
            )}
            <button
              type="button"
              onClick={handleRun}
              disabled={processing}
              className="inline-flex items-center gap-2 rounded-lg bg-blue-700 hover:bg-blue-800 px-5 py-2.5 text-sm font-semibold text-white cursor-pointer"
            >
              <Play className="w-4 h-4" />
              Run Optimization
            </button>
          </div>
        )}

      {/* Protect PDF */}
      {tool.id === 'protect-pdf' && files.length > 0 && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 p-5 space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Document Open Password (Required)
              </label>
              <input
                type="password"
                value={userPassword}
                onChange={(e) => setUserPassword(e.target.value)}
                placeholder="Enter strong password"
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Permissions / Owner Password (Optional)
              </label>
              <input
                type="password"
                value={ownerPassword}
                onChange={(e) => setOwnerPassword(e.target.value)}
                placeholder="Defaults to distinct owner key"
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm"
              />
            </div>
          </div>

          <div className="flex flex-wrap gap-6 pt-1 text-sm text-slate-700 dark:text-slate-300">
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input type="checkbox" checked={allowPrinting} onChange={(e) => setAllowPrinting(e.target.checked)} className="accent-blue-700" />
              Allow Printing
            </label>
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input type="checkbox" checked={allowCopying} onChange={(e) => setAllowCopying(e.target.checked)} className="accent-blue-700" />
              Allow Copying Text & Images
            </label>
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input type="checkbox" checked={allowEditing} onChange={(e) => setAllowEditing(e.target.checked)} className="accent-blue-700" />
              Allow Editing & Annotations
            </label>
          </div>

          <button
            type="button"
            onClick={handleRun}
            disabled={processing}
            className="inline-flex items-center gap-2 rounded-lg bg-slate-900 dark:bg-blue-600 hover:bg-slate-800 px-5 py-2.5 text-sm font-semibold text-white cursor-pointer"
          >
            <Lock className="w-4 h-4" />
            Encrypt & Protect PDF
          </button>
        </div>
      )}

      {/* Unlock PDF / Verify PDF Security */}
      {(tool.id === 'unlock-pdf' || tool.id === 'verify-pdf-security') && files.length > 0 && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 p-5 space-y-4">
          <div className="max-w-md">
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
              {tool.id === 'unlock-pdf'
                ? 'Authorized PDF Password (Required)'
                : 'PDF Password (Only if inspecting an encrypted file)'}
            </label>
            <input
              type="password"
              value={unlockPassword}
              onChange={(e) => setUnlockPassword(e.target.value)}
              placeholder="Enter password"
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm"
            />
          </div>
          {tool.id === 'unlock-pdf' && (
            <p className="text-xs text-slate-500 dark:text-slate-400">
              DocuMaster only unlocks PDFs when you supply the valid authorized password. Encryption is never bypassed.
            </p>
          )}
          <button
            type="button"
            onClick={handleRun}
            disabled={processing}
            className="inline-flex items-center gap-2 rounded-lg bg-blue-700 hover:bg-blue-800 px-5 py-2.5 text-sm font-semibold text-white cursor-pointer"
          >
            {tool.id === 'unlock-pdf' ? <Unlock className="w-4 h-4" /> : <ShieldCheck className="w-4 h-4" />}
            {tool.id === 'unlock-pdf' ? 'Remove Password' : 'Inspect PDF Security & Metadata'}
          </button>
        </div>
      )}

      {/* Security Inspector Output */}
      {summary && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 flex items-center justify-between">
            <span className="font-display text-sm font-semibold text-slate-900 dark:text-white">
              PDF Security & Metadata Audit
            </span>
            <span className="font-mono text-xs text-slate-600 dark:text-slate-300">
              {summary.encrypted ? 'Encrypted / Protected' : 'Unencrypted Standard PDF'}
            </span>
          </div>
          <dl className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 divide-y sm:divide-y-0 sm:gap-px bg-slate-200 dark:bg-slate-800">
            {[
              ['Pages', String(summary.pageCount)],
              ['Encryption Detected', summary.encrypted ? 'Yes' : 'No'],
              ['Title', summary.title || '—'],
              ['Author', summary.author || '—'],
              ['Creator', summary.creator || '—'],
              ['Producer', summary.producer || '—'],
              ['Subject', summary.subject || '—'],
              ['Keywords', summary.keywords || '—'],
              [
                'Page 1 Size',
                summary.pageDimensions[0]
                  ? `${summary.pageDimensions[0].widthPt} × ${summary.pageDimensions[0].heightPt} pt`
                  : '—',
              ],
            ].map(([k, v]) => (
              <div key={k} className="bg-white dark:bg-slate-950 p-4">
                <dt className="text-xs text-slate-500 dark:text-slate-400">{k}</dt>
                <dd className="mt-1 text-sm font-medium text-slate-900 dark:text-white font-mono break-all">
                  {v}
                </dd>
              </div>
            ))}
          </dl>
        </div>
      )}

      {/* Interactive Permanent Redaction Studio */}
      {tool.id === 'redact-pdf' && files.length > 0 && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 px-4 py-3">
            <div className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300">
              <ShieldAlert className="w-4 h-4 text-rose-600 shrink-0" />
              <span>
                Click and drag on the page to mark sensitive areas. Redacted pages are permanently rasterized to eliminate all underlying text.
              </span>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={redactPage <= 1}
                onClick={() => setRedactPage((p) => Math.max(1, p - 1))}
                className="p-1.5 rounded border border-slate-300 dark:border-slate-700 disabled:opacity-40 cursor-pointer"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <span className="font-mono text-xs tabular-nums">
                Page {redactPage} / {redactTotalPages || 1}
              </span>
              <button
                type="button"
                disabled={redactPage >= redactTotalPages}
                onClick={() => setRedactPage((p) => Math.min(redactTotalPages, p + 1))}
                className="p-1.5 rounded border border-slate-300 dark:border-slate-700 disabled:opacity-40 cursor-pointer"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => setRedactions((prev) => prev.filter((r) => r.pageNumber !== redactPage))}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-300 dark:border-slate-700 px-2.5 py-1.5 text-xs text-rose-600 hover:bg-rose-50 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Clear Page
              </button>
              <button
                type="button"
                onClick={handleRun}
                disabled={processing || redactions.length === 0}
                className="inline-flex items-center gap-1.5 rounded-lg bg-rose-700 hover:bg-rose-800 px-4 py-1.5 text-xs font-semibold text-white disabled:opacity-50 cursor-pointer"
              >
                Apply Permanent Redaction ({redactions.length})
              </button>
            </div>
          </div>

          <div className="flex justify-center bg-slate-100 dark:bg-slate-950 rounded-xl border border-slate-200 dark:border-slate-800 p-4 overflow-auto">
            <div
              onMouseDown={handleCanvasPointerDown}
              onMouseMove={handleCanvasPointerMove}
              onMouseUp={handleCanvasPointerUp}
              onMouseLeave={handleCanvasPointerUp}
              className="relative inline-block select-none cursor-crosshair shadow-md"
            >
              <canvas ref={canvasRef} className="block max-w-full h-auto bg-white" />
              {currentPageBoxes.map((b) => (
                <div
                  key={b.id}
                  style={{
                    left: `${b.xRatio * 100}%`,
                    top: `${b.yRatio * 100}%`,
                    width: `${b.wRatio * 100}%`,
                    height: `${b.hRatio * 100}%`,
                  }}
                  className="absolute bg-black/90 border border-rose-500 flex items-center justify-center group"
                >
                  <button
                    type="button"
                    onMouseDown={(e) => e.stopPropagation()}
                    onClick={(e) => {
                      e.stopPropagation();
                      setRedactions((prev) => prev.filter((item) => item.id !== b.id));
                    }}
                    className="opacity-0 group-hover:opacity-100 text-[10px] bg-rose-600 text-white px-1.5 py-0.5 rounded cursor-pointer"
                  >
                    Remove
                  </button>
                </div>
              ))}
              {drawStart && drawCurrent && (
                <div
                  style={{
                    left: `${Math.min(drawStart.x, drawCurrent.x) * 100}%`,
                    top: `${Math.min(drawStart.y, drawCurrent.y) * 100}%`,
                    width: `${Math.abs(drawCurrent.x - drawStart.x) * 100}%`,
                    height: `${Math.abs(drawCurrent.y - drawStart.y) * 100}%`,
                  }}
                  className="absolute bg-black/60 border-2 border-dashed border-rose-500 pointer-events-none"
                />
              )}
            </div>
          </div>
        </div>
      )}

      {processing && <ProgressPanel progress={progress} statusLabel="Running PDF security / optimization engine..." />}

      {error && (
        <div role="alert" className="rounded-xl border border-rose-200 dark:border-rose-900/60 bg-rose-50 dark:bg-rose-950/40 p-4 flex items-start gap-3 text-sm text-rose-800 dark:text-rose-200">
          <AlertCircle className="w-5 h-5 text-rose-600 shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      )}

      {report && (
        <ResultDownloadPanel
          report={report}
          onReset={() => {
            setReport(null);
            setFiles([]);
            setRedactions([]);
          }}
        />
      )}
    </div>
  );
};
