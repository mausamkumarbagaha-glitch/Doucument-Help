import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowDownUp,
  Copy,
  FilePlus2,
  GitCompare,
  Play,
  Plus,
  RotateCw,
  Trash2,
} from 'lucide-react';
import { ProgressPanel } from '../../components/ProgressPanel';
import { ResultDownloadPanel } from '../../components/ResultDownloadPanel';
import { UniversalUploader } from '../../components/UniversalUploader';
import { usePlatform } from '../../context/PlatformContext';
import {
  buildOrganizedPdf,
  compareTwoPdfs,
  cropAndResizePdf,
  generatePdfThumbnails,
  mergePdfs,
  removeBlankPdfPages,
  splitPdf,
  type PageEditSpec,
} from '../../services/pdfService';
import type { ProcessingReport, ToolDefinition } from '../../types/platform';
import { reportTelemetry } from '../../utils/fileUtils';

interface VisualPageCard extends PageEditSpec {
  thumbUrl: string;
  label: string;
  selected: boolean;
}

export const PdfOrganizeWorkspace: React.FC<{ tool: ToolDefinition }> = ({ tool }) => {
  const { authToken } = usePlatform();
  const [files, setFiles] = useState<File[]>([]);
  const [extraFiles, setExtraFiles] = useState<Record<string, File>>({});
  const [pages, setPages] = useState<VisualPageCard[]>([]);
  const [dragIdx, setDragIdx] = useState<number | null>(null);
  const insertPdfInputRef = useRef<HTMLInputElement>(null);

  // Split options
  const [splitMode, setSplitMode] = useState<'range' | 'every' | 'size'>('range');
  const [splitRange, setSplitRange] = useState('1-2');
  const [maxChunkKb, setMaxChunkKb] = useState(500);

  // Crop / resize options
  const [cropTop, setCropTop] = useState(0);
  const [cropRight, setCropRight] = useState(0);
  const [cropBottom, setCropBottom] = useState(0);
  const [cropLeft, setCropLeft] = useState(0);
  const [targetSize, setTargetSize] = useState<'keep' | 'A4' | 'Letter' | 'Legal'>('A4');
  const [orientation, setOrientation] = useState<'keep' | 'portrait' | 'landscape'>('keep');

  // Blank threshold
  const [blankThreshold, setBlankThreshold] = useState(0.992);

  // Portfolio title
  const [portfolioTitle, setPortfolioTitle] = useState('Document Portfolio');

  // Compare result
  const [compareResult, setCompareResult] = useState<Awaited<ReturnType<typeof compareTwoPdfs>> | null>(null);

  const [processing, setProcessing] = useState(false);
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [report, setReport] = useState<ProcessingReport | null>(null);

  const isVisualPageMode = ['organize-pdf', 'rotate-pdf', 'extract-pages'].includes(tool.id);

  useEffect(() => {
    setFiles([]);
    setPages([]);
    setReport(null);
    setCompareResult(null);
    setError(null);
  }, [tool.id]);

  useEffect(() => {
    let active = true;
    if (!isVisualPageMode || files.length === 0) {
      setPages([]);
      return;
    }
    setError(null);
    (async () => {
      try {
        const thumbs = await generatePdfThumbnails(files[0], 60);
        if (!active) return;
        setPages(
          thumbs.map((t) => ({
            id: `p_${t.pageNumber}_${Math.random().toString(36).slice(2, 7)}`,
            source: 'primary',
            sourceIndex: t.pageNumber - 1,
            rotation: 0,
            thumbUrl: t.dataUrl,
            label: `Page ${t.pageNumber}`,
            selected: tool.id === 'extract-pages' ? t.pageNumber === 1 : true,
          }))
        );
      } catch (err) {
        if (!active) return;
        setError(err instanceof Error ? err.message : 'Unable to load PDF pages.');
      }
    })();
    return () => {
      active = false;
    };
  }, [files, isVisualPageMode, tool.id]);

  const handleInsertExtraPdf = async (file: File | undefined) => {
    if (!file) return;
    try {
      const key = `extra_${Date.now()}`;
      const thumbs = await generatePdfThumbnails(file, 30);
      setExtraFiles((prev) => ({ ...prev, [key]: file }));
      setPages((prev) => [
        ...prev,
        ...thumbs.map((t) => ({
          id: `${key}_${t.pageNumber}`,
          source: 'extra' as const,
          sourceIndex: t.pageNumber - 1,
          extraFileKey: key,
          rotation: 0,
          thumbUrl: t.dataUrl,
          label: `${file.name.slice(0, 12)} p${t.pageNumber}`,
          selected: true,
        })),
      ]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to insert pages from PDF.');
    }
  };

  const rotatePage = (idx: number, deg = 90) => {
    setPages((prev) =>
      prev.map((p, i) => (i === idx ? { ...p, rotation: (p.rotation + deg) % 360 } : p))
    );
  };

  const rotateAll = (deg: number) => {
    setPages((prev) => prev.map((p) => ({ ...p, rotation: (p.rotation + deg) % 360 })));
  };

  const duplicatePage = (idx: number) => {
    setPages((prev) => {
      const copy = [...prev];
      const item = copy[idx];
      copy.splice(idx + 1, 0, {
        ...item,
        id: `${item.id}_dup_${Date.now()}`,
        label: `${item.label} (Copy)`,
      });
      return copy;
    });
  };

  const deletePage = (idx: number) => {
    setPages((prev) => prev.filter((_, i) => i !== idx));
  };

  const insertBlank = () => {
    setPages((prev) => [
      ...prev,
      {
        id: `blank_${Date.now()}`,
        source: 'blank',
        sourceIndex: 0,
        rotation: 0,
        thumbUrl: '',
        label: 'Blank Page',
        selected: true,
      },
    ]);
  };

  const reverseOrder = () => {
    setPages((prev) => [...prev].reverse());
  };

  const handleDropPage = (targetIdx: number) => {
    if (dragIdx === null || dragIdx === targetIdx) return;
    setPages((prev) => {
      const copy = [...prev];
      const [moved] = copy.splice(dragIdx, 1);
      copy.splice(targetIdx, 0, moved);
      return copy;
    });
    setDragIdx(null);
  };

  const handleExecute = async () => {
    setProcessing(true);
    setProgress(10);
    setError(null);
    setReport(null);
    setCompareResult(null);
    const started = Date.now();

    try {
      if (tool.id === 'merge-pdf' || tool.id === 'pdf-portfolio') {
        const res = await mergePdfs(
          files,
          { includePortfolioCover: tool.id === 'pdf-portfolio', portfolioTitle },
          setProgress
        );
        setReport(res);
      } else if (tool.id === 'split-pdf') {
        if (files.length === 0) throw new Error('Upload a PDF file to split.');
        const res = await splitPdf(files[0], splitMode, { pageRange: splitRange, maxChunkKb }, setProgress);
        setReport(res);
      } else if (isVisualPageMode) {
        if (files.length === 0) throw new Error('Upload a PDF file first.');
        const chosen =
          tool.id === 'extract-pages' ? pages.filter((p) => p.selected) : pages;
        if (chosen.length === 0) throw new Error('Select at least one page to keep.');
        const res = await buildOrganizedPdf(files[0], chosen, extraFiles, setProgress);
        setReport(res);
      } else if (tool.id === 'crop-resize-pdf') {
        if (files.length === 0) throw new Error('Upload a PDF file first.');
        const res = await cropAndResizePdf(files[0], {
          cropTopPt: cropTop,
          cropRightPt: cropRight,
          cropBottomPt: cropBottom,
          cropLeftPt: cropLeft,
          targetSize,
          orientation,
        });
        setProgress(100);
        setReport(res);
      } else if (tool.id === 'remove-blank-pages') {
        if (files.length === 0) throw new Error('Upload a PDF file first.');
        const res = await removeBlankPdfPages(files[0], blankThreshold, setProgress);
        setReport(res);
      } else if (tool.id === 'compare-pdf') {
        if (files.length < 2) throw new Error('Upload 2 PDF files to compare.');
        const diffRes = await compareTwoPdfs(files[0], files[1]);
        setProgress(100);
        setCompareResult(diffRes);
      }

      void reportTelemetry(
        {
          toolId: tool.id,
          toolName: tool.name,
          fileName: files[0]?.name,
          success: true,
          durationMs: Date.now() - started,
        },
        authToken
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'PDF operation failed.';
      setError(msg);
      void reportTelemetry(
        { toolId: tool.id, toolName: tool.name, success: false, durationMs: Date.now() - started, errorMessage: msg },
        authToken
      );
    } finally {
      setProcessing(false);
    }
  };

  return (
    <div className="space-y-6">
      <UniversalUploader
        accept=".pdf,application/pdf"
        acceptLabel={tool.acceptLabel}
        multiple={Boolean(tool.multiple)}
        allowReorder={tool.id === 'merge-pdf' || tool.id === 'pdf-portfolio'}
        files={files}
        onFilesChange={(next) => {
          setFiles(next);
          setReport(null);
          setCompareResult(null);
        }}
      />

      {/* Merge / Portfolio controls */}
      {(tool.id === 'merge-pdf' || tool.id === 'pdf-portfolio') && files.length >= 2 && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 p-5 flex flex-col sm:flex-row items-start sm:items-end justify-between gap-4">
          {tool.id === 'pdf-portfolio' ? (
            <div className="flex-1 w-full">
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Portfolio Cover Title
              </label>
              <input
                type="text"
                value={portfolioTitle}
                onChange={(e) => setPortfolioTitle(e.target.value)}
                className="w-full max-w-md rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm"
              />
            </div>
          ) : (
            <p className="text-sm text-slate-600 dark:text-slate-400">
              Use the up/down arrows above to reorder files before merging {files.length} PDFs.
            </p>
          )}
          <button
            type="button"
            onClick={handleExecute}
            disabled={processing}
            className="inline-flex items-center gap-2 rounded-lg bg-blue-700 hover:bg-blue-800 px-5 py-2.5 text-sm font-semibold text-white cursor-pointer whitespace-nowrap"
          >
            <Play className="w-4 h-4" />
            {tool.id === 'pdf-portfolio' ? 'Build PDF Portfolio' : `Merge ${files.length} PDFs`}
          </button>
        </div>
      )}

      {/* Split Controls */}
      {tool.id === 'split-pdf' && files.length > 0 && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 p-5 space-y-4">
          <div className="flex flex-wrap gap-2">
            {(
              [
                ['range', 'Extract Page Range'],
                ['every', 'Split Every Page'],
                ['size', 'Split by File Size'],
              ] as const
            ).map(([m, label]) => (
              <button
                key={m}
                type="button"
                onClick={() => setSplitMode(m)}
                className={`px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                  splitMode === m
                    ? 'bg-slate-900 dark:bg-blue-600 text-white'
                    : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {splitMode === 'range' && (
            <div className="max-w-sm">
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Pages to Extract (e.g. 1-3, 5)
              </label>
              <input
                type="text"
                value={splitRange}
                onChange={(e) => setSplitRange(e.target.value)}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm font-mono"
              />
            </div>
          )}

          {splitMode === 'size' && (
            <div className="max-w-sm">
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Target Maximum Size per Chunk (KB)
              </label>
              <input
                type="number"
                min={50}
                max={25000}
                value={maxChunkKb}
                onChange={(e) => setMaxChunkKb(Number(e.target.value))}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm font-mono"
              />
            </div>
          )}

          <button
            type="button"
            onClick={handleExecute}
            disabled={processing}
            className="inline-flex items-center gap-2 rounded-lg bg-blue-700 hover:bg-blue-800 px-5 py-2.5 text-sm font-semibold text-white cursor-pointer"
          >
            <Play className="w-4 h-4" />
            Split PDF
          </button>
        </div>
      )}

      {/* Visual Drag & Drop Page Organizer / Rotator / Extractor */}
      {isVisualPageMode && pages.length > 0 && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 px-4 py-3">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => rotateAll(90)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 cursor-pointer"
              >
                <RotateCw className="w-3.5 h-3.5" />
                Rotate All 90°
              </button>
              <button
                type="button"
                onClick={reverseOrder}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 cursor-pointer"
              >
                <ArrowDownUp className="w-3.5 h-3.5" />
                Reverse Order
              </button>
              <button
                type="button"
                onClick={insertBlank}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                Insert Blank Page
              </button>
              <button
                type="button"
                onClick={() => insertPdfInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 cursor-pointer"
              >
                <FilePlus2 className="w-3.5 h-3.5" />
                Insert Another PDF
              </button>
              <input
                ref={insertPdfInputRef}
                type="file"
                accept=".pdf,application/pdf"
                className="hidden"
                onChange={(e) => {
                  void handleInsertExtraPdf(e.target.files?.[0]);
                  e.target.value = '';
                }}
              />
            </div>

            <button
              type="button"
              onClick={handleExecute}
              disabled={processing}
              className="inline-flex items-center gap-2 rounded-lg bg-blue-700 hover:bg-blue-800 px-4 py-2 text-xs font-semibold text-white cursor-pointer"
            >
              <Play className="w-3.5 h-3.5" />
              {tool.id === 'extract-pages'
                ? `Extract ${pages.filter((p) => p.selected).length} Pages`
                : `Save ${pages.length}-Page PDF`}
            </button>
          </div>

          <p className="text-xs text-slate-500 dark:text-slate-400">
            Drag and drop page cards to reorder. Use individual card buttons to rotate, duplicate, or remove pages.
          </p>

          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-4">
            {pages.map((p, idx) => (
              <div
                key={p.id}
                draggable
                onDragStart={() => setDragIdx(idx)}
                onDragOver={(e) => e.preventDefault()}
                onDrop={() => handleDropPage(idx)}
                className={`rounded-xl border bg-white dark:bg-slate-900 overflow-hidden transition-all cursor-grab active:cursor-grabbing ${
                  tool.id === 'extract-pages' && p.selected
                    ? 'border-blue-600 ring-2 ring-blue-600/20'
                    : 'border-slate-200 dark:border-slate-800'
                }`}
              >
                <div
                  onClick={() => {
                    if (tool.id === 'extract-pages') {
                      setPages((prev) =>
                        prev.map((item, i) => (i === idx ? { ...item, selected: !item.selected } : item))
                      );
                    }
                  }}
                  className="h-36 bg-slate-100 dark:bg-slate-950 flex items-center justify-center p-2 overflow-hidden"
                >
                  {p.thumbUrl ? (
                    <img
                      src={p.thumbUrl}
                      alt={p.label}
                      style={{ transform: `rotate(${p.rotation}deg)` }}
                      className="max-h-32 max-w-full object-contain transition-transform shadow-xs bg-white"
                    />
                  ) : (
                    <div className="w-20 h-28 bg-white border border-dashed border-slate-300 flex items-center justify-center text-[10px] text-slate-400">
                      Blank
                    </div>
                  )}
                </div>

                <div className="px-2.5 py-2 border-t border-slate-100 dark:border-slate-800 space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-mono font-medium text-slate-800 dark:text-slate-200 truncate">
                      {idx + 1}. {p.label}
                    </span>
                    {p.rotation !== 0 && (
                      <span className="font-mono text-[10px] text-blue-600">{p.rotation}°</span>
                    )}
                  </div>
                  <div className="flex items-center justify-between gap-1">
                    <button
                      type="button"
                      onClick={() => rotatePage(idx, 90)}
                      title="Rotate 90°"
                      className="p-1.5 rounded text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                    >
                      <RotateCw className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => duplicatePage(idx)}
                      title="Duplicate page"
                      className="p-1.5 rounded text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                    >
                      <Copy className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => deletePage(idx)}
                      title="Delete page"
                      className="p-1.5 rounded text-slate-500 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Crop & Resize controls */}
      {tool.id === 'crop-resize-pdf' && files.length > 0 && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 p-5 space-y-4">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
            {[
              ['Crop Top (pt)', cropTop, setCropTop],
              ['Crop Right (pt)', cropRight, setCropRight],
              ['Crop Bottom (pt)', cropBottom, setCropBottom],
              ['Crop Left (pt)', cropLeft, setCropLeft],
            ].map(([label, val, setter]) => (
              <div key={label as string}>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                  {label as string}
                </label>
                <input
                  type="number"
                  min={0}
                  max={300}
                  value={val as number}
                  onChange={(e) => (setter as React.Dispatch<React.SetStateAction<number>>)(Number(e.target.value))}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm font-mono"
                />
              </div>
            ))}
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Resize Paper Standard
              </label>
              <select
                value={targetSize}
                onChange={(e) => setTargetSize(e.target.value as 'keep' | 'A4' | 'Letter' | 'Legal')}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm"
              >
                <option value="keep">Keep Original Size</option>
                <option value="A4">Resize to A4</option>
                <option value="Letter">Resize to US Letter</option>
                <option value="Legal">Resize to US Legal</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Page Orientation
              </label>
              <select
                value={orientation}
                onChange={(e) => setOrientation(e.target.value as 'keep' | 'portrait' | 'landscape')}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm"
              >
                <option value="keep">Keep Original Orientation</option>
                <option value="portrait">Force Portrait</option>
                <option value="landscape">Force Landscape</option>
              </select>
            </div>
          </div>
          <button
            type="button"
            onClick={handleExecute}
            disabled={processing}
            className="inline-flex items-center gap-2 rounded-lg bg-blue-700 hover:bg-blue-800 px-5 py-2.5 text-sm font-semibold text-white cursor-pointer"
          >
            <Play className="w-4 h-4" />
            Apply Crop & Resize
          </button>
        </div>
      )}

      {/* Remove Blank Pages controls */}
      {tool.id === 'remove-blank-pages' && files.length > 0 && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 p-5 space-y-4">
          <div className="max-w-md">
            <div className="flex justify-between text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
              <span>Blank Page White-Pixel Sensitivity</span>
              <span className="font-mono tabular-nums">{(blankThreshold * 100).toFixed(1)}%</span>
            </div>
            <input
              type="range"
              min={0.95}
              max={0.999}
              step={0.002}
              value={blankThreshold}
              onChange={(e) => setBlankThreshold(Number(e.target.value))}
              className="w-full accent-blue-700"
            />
          </div>
          <button
            type="button"
            onClick={handleExecute}
            disabled={processing}
            className="inline-flex items-center gap-2 rounded-lg bg-blue-700 hover:bg-blue-800 px-5 py-2.5 text-sm font-semibold text-white cursor-pointer"
          >
            <Play className="w-4 h-4" />
            Scan & Remove Blank Pages
          </button>
        </div>
      )}

      {/* Compare Two PDFs */}
      {tool.id === 'compare-pdf' && files.length >= 2 && (
        <div className="flex justify-end">
          <button
            type="button"
            onClick={handleExecute}
            disabled={processing}
            className="inline-flex items-center gap-2 rounded-lg bg-blue-700 hover:bg-blue-800 px-5 py-2.5 text-sm font-semibold text-white cursor-pointer"
          >
            <GitCompare className="w-4 h-4" />
            Compare First Two PDFs
          </button>
        </div>
      )}

      {compareResult && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 overflow-hidden">
          <div className="grid grid-cols-2 sm:grid-cols-4 divide-x divide-slate-200 dark:divide-slate-800 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900">
            <div className="p-3.5"><p className="text-xs text-slate-500">PDF A Pages</p><p className="font-mono text-sm font-semibold tabular-nums">{compareResult.pagesA}</p></div>
            <div className="p-3.5"><p className="text-xs text-slate-500">PDF B Pages</p><p className="font-mono text-sm font-semibold tabular-nums">{compareResult.pagesB}</p></div>
            <div className="p-3.5"><p className="text-xs text-emerald-700 dark:text-emerald-400">Added Lines</p><p className="font-mono text-sm font-semibold text-emerald-700 dark:text-emerald-400 tabular-nums">+{compareResult.addedLines}</p></div>
            <div className="p-3.5"><p className="text-xs text-rose-700 dark:text-rose-400">Removed Lines</p><p className="font-mono text-sm font-semibold text-rose-700 dark:text-rose-400 tabular-nums">-{compareResult.removedLines}</p></div>
          </div>
          <div className="p-4 max-h-96 overflow-y-auto font-mono text-xs space-y-0.5">
            {compareResult.diff.map((part, i) => (
              <pre
                key={i}
                className={`whitespace-pre-wrap px-2 py-0.5 rounded ${
                  part.added
                    ? 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-900 dark:text-emerald-200'
                    : part.removed
                    ? 'bg-rose-50 dark:bg-rose-950/50 text-rose-900 dark:text-rose-200 line-through'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                {part.value}
              </pre>
            ))}
          </div>
        </div>
      )}

      {processing && <ProgressPanel progress={progress} statusLabel="Processing PDF pages..." />}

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
            setPages([]);
          }}
        />
      )}
    </div>
  );
};
