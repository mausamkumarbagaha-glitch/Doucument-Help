import React, { useEffect, useState } from 'react';
import { AlertCircle, Check, Play } from 'lucide-react';
import { ProgressPanel } from '../../components/ProgressPanel';
import { ResultDownloadPanel } from '../../components/ResultDownloadPanel';
import { UniversalUploader } from '../../components/UniversalUploader';
import { usePlatform } from '../../context/PlatformContext';
import {
  convertPdfToDocument,
  convertPdfToImages,
  generatePdfThumbnails,
  inspectPdfFile,
} from '../../services/pdfService';
import type { ProcessingReport, ToolDefinition } from '../../types/platform';
import { reportTelemetry } from '../../utils/fileUtils';

const IMAGE_FORMATS = ['jpg', 'png', 'webp', 'tiff', 'bmp', 'gif'] as const;
const DOC_FORMATS = ['docx', 'xlsx', 'pptx', 'txt', 'html', 'rtf', 'csv', 'md'] as const;

function defaultTargetFromTool(toolId: string): string {
  const map: Record<string, string> = {
    'pdf-to-jpg': 'jpg',
    'pdf-to-png': 'png',
    'pdf-to-webp': 'webp',
    'pdf-to-tiff': 'tiff',
    'pdf-to-bmp': 'bmp',
    'pdf-to-gif': 'gif',
    'pdf-pages-to-images': 'png',
    'pdf-to-word': 'docx',
    'pdf-to-excel': 'xlsx',
    'pdf-to-pptx': 'pptx',
    'pdf-to-txt': 'txt',
    'pdf-to-html': 'html',
    'pdf-to-rtf': 'rtf',
    'pdf-to-csv': 'csv',
    'pdf-to-markdown': 'md',
  };
  return map[toolId] || 'jpg';
}

export const PdfConvertWorkspace: React.FC<{ tool: ToolDefinition }> = ({ tool }) => {
  const { authToken, pendingFiles, setPendingFiles } = usePlatform();
  const [files, setFiles] = useState<File[]>([]);
  const [target, setTarget] = useState<string>(() => defaultTargetFromTool(tool.id));
  const [pageMode, setPageMode] = useState<'all' | 'range' | 'select'>('all');
  const [pageRange, setPageRange] = useState('1');
  const [dpi, setDpi] = useState(150);
  const [quality, setQuality] = useState(0.9);
  const [totalPages, setTotalPages] = useState<number>(0);
  const [thumbs, setThumbs] = useState<Array<{ pageNumber: number; dataUrl: string }>>([]);
  const [selectedPages, setSelectedPages] = useState<number[]>([]);
  const [loadingThumbs, setLoadingThumbs] = useState(false);

  const [processing, setProcessing] = useState(false);
  const [progress, setProgress] = useState(0);
  const [statusLabel, setStatusLabel] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [report, setReport] = useState<ProcessingReport | null>(null);

  useEffect(() => {
    setTarget(defaultTargetFromTool(tool.id));
    setReport(null);
    setError(null);
  }, [tool.id]);

  useEffect(() => {
    if (pendingFiles.length > 0 && pendingFiles[0].name.toLowerCase().endsWith('.pdf')) {
      setFiles(pendingFiles);
      setPendingFiles([]);
    }
  }, [pendingFiles, setPendingFiles]);

  useEffect(() => {
    let active = true;
    if (files.length === 0) {
      setTotalPages(0);
      setThumbs([]);
      setSelectedPages([]);
      return;
    }
    setError(null);
    setLoadingThumbs(true);
    (async () => {
      try {
        const info = await inspectPdfFile(files[0]);
        if (!active) return;
        setTotalPages(info.pageCount);
        setPageRange(`1-${info.pageCount}`);
        const rendered = await generatePdfThumbnails(files[0], 24);
        if (!active) return;
        setThumbs(rendered);
        setSelectedPages(rendered.map((r) => r.pageNumber));
      } catch (err) {
        if (!active) return;
        setError(err instanceof Error ? err.message : 'Unable to read PDF file.');
      } finally {
        if (active) setLoadingThumbs(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [files]);

  const isImageTarget = (IMAGE_FORMATS as readonly string[]).includes(target);

  const togglePagePick = (num: number) => {
    setSelectedPages((prev) =>
      prev.includes(num) ? prev.filter((p) => p !== num) : [...prev, num].sort((a, b) => a - b)
    );
  };

  const handleConvert = async () => {
    if (files.length === 0) {
      setError('Please upload at least one PDF file.');
      return;
    }
    setProcessing(true);
    setProgress(5);
    setError(null);
    setReport(null);
    const started = Date.now();

    try {
      const effectiveRange =
        pageMode === 'all'
          ? 'all'
          : pageMode === 'select'
          ? selectedPages.join(',')
          : pageRange;

      if (pageMode === 'select' && selectedPages.length === 0) {
        throw new Error('Select at least one page thumbnail to convert.');
      }

      const aggregatedOutputs: ProcessingReport['outputs'] = [];
      const aggregatedWarnings: string[] = [];
      let lastStats: ProcessingReport['stats'] = [];

      for (let i = 0; i < files.length; i++) {
        const file = files[i];
        setStatusLabel(`Converting ${file.name} (${i + 1}/${files.length}) to ${target.toUpperCase()}...`);
        const singleRange = i === 0 ? effectiveRange : 'all';
        const res = isImageTarget
          ? await convertPdfToImages(
              file,
              {
                format: target as (typeof IMAGE_FORMATS)[number],
                pageRange: singleRange,
                dpi,
                quality,
              },
              (p) => setProgress(Math.round(((i + p / 100) / files.length) * 100))
            )
          : await convertPdfToDocument(
              file,
              target as (typeof DOC_FORMATS)[number],
              singleRange,
              (p) => setProgress(Math.round(((i + p / 100) / files.length) * 100))
            );
        aggregatedOutputs.push(...res.outputs);
        if (res.warnings) aggregatedWarnings.push(...res.warnings);
        if (res.stats) lastStats = res.stats;
      }

      const finalReport: ProcessingReport = {
        outputs: aggregatedOutputs,
        warnings: Array.from(new Set(aggregatedWarnings)),
        stats:
          files.length > 1
            ? [
                { label: 'PDFs Processed', value: String(files.length) },
                { label: 'Total Outputs', value: String(aggregatedOutputs.length) },
                { label: 'Format', value: target.toUpperCase() },
              ]
            : lastStats,
      };
      setReport(finalReport);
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
      const msg = err instanceof Error ? err.message : 'Conversion failed.';
      setError(msg);
      void reportTelemetry(
        {
          toolId: tool.id,
          toolName: tool.name,
          fileName: files[0]?.name,
          success: false,
          durationMs: Date.now() - started,
          errorMessage: msg,
        },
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
        acceptLabel="PDF Documents (.pdf)"
        multiple={isImageTarget || Boolean(tool.multiple)}
        files={files}
        onFilesChange={(next) => {
          setFiles(next);
          setReport(null);
        }}
      />

      {files.length > 0 && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 pt-2">
          {/* Options Panel */}
          <div className="lg:col-span-2 space-y-5">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                  Output Format
                </label>
                <select
                  value={target}
                  onChange={(e) => setTarget(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm text-slate-900 dark:text-white"
                >
                  <optgroup label="Image Formats">
                    <option value="jpg">JPG Image (.jpg)</option>
                    <option value="png">PNG Image (.png)</option>
                    <option value="webp">WebP Image (.webp)</option>
                    <option value="tiff">TIFF Archival (.tiff)</option>
                    <option value="bmp">BMP Bitmap (.bmp)</option>
                    <option value="gif">GIF Image (.gif)</option>
                  </optgroup>
                  <optgroup label="Document & Data Formats">
                    <option value="docx">Word Document (.docx)</option>
                    <option value="xlsx">Excel Workbook (.xlsx)</option>
                    <option value="pptx">PowerPoint Deck (.pptx)</option>
                    <option value="csv">CSV Table (.csv)</option>
                    <option value="txt">Plain Text (.txt)</option>
                    <option value="html">HTML Web Page (.html)</option>
                    <option value="rtf">Rich Text (.rtf)</option>
                    <option value="md">Markdown (.md)</option>
                  </optgroup>
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                  Pages to Convert {totalPages > 0 ? `(${totalPages} total)` : ''}
                </label>
                <div className="flex rounded-lg bg-slate-100 dark:bg-slate-800 p-1 gap-1">
                  {(['all', 'range', 'select'] as const).map((m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => setPageMode(m)}
                      className={`flex-1 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                        pageMode === m
                          ? 'bg-white dark:bg-slate-950 text-slate-950 dark:text-white shadow-xs'
                          : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                      }`}
                    >
                      {m === 'all' ? 'All Pages' : m === 'range' ? 'Range' : 'Pick Pages'}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {pageMode === 'range' && (
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                  Page Range (e.g. 1-3, 5, 7)
                </label>
                <input
                  type="text"
                  value={pageRange}
                  onChange={(e) => setPageRange(e.target.value)}
                  placeholder="1-3, 5"
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono text-slate-900 dark:text-white"
                />
              </div>
            )}

            {isImageTarget && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                    Resolution (DPI)
                  </label>
                  <select
                    value={dpi}
                    onChange={(e) => setDpi(Number(e.target.value))}
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono text-slate-900 dark:text-white"
                  >
                    <option value={72}>72 DPI (Screen / Smallest)</option>
                    <option value={150}>150 DPI (Standard / Crisp)</option>
                    <option value={200}>200 DPI (High Detail)</option>
                    <option value={300}>300 DPI (Print Quality)</option>
                  </select>
                </div>

                <div>
                  <div className="flex justify-between text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                    <span>Image Quality</span>
                    <span className="font-mono tabular-nums">{Math.round(quality * 100)}%</span>
                  </div>
                  <input
                    type="range"
                    min={0.3}
                    max={1}
                    step={0.05}
                    value={quality}
                    onChange={(e) => setQuality(Number(e.target.value))}
                    className="w-full accent-blue-700"
                  />
                </div>
              </div>
            )}

            {/* Interactive page thumbnail picker */}
            {pageMode === 'select' && (
              <div className="space-y-2">
                <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
                  <span>Click pages to include ({selectedPages.length} selected)</span>
                  <div className="flex gap-3">
                    <button
                      type="button"
                      onClick={() => setSelectedPages(thumbs.map((t) => t.pageNumber))}
                      className="text-blue-700 dark:text-blue-400 hover:underline cursor-pointer"
                    >
                      Select all
                    </button>
                    <button
                      type="button"
                      onClick={() => setSelectedPages([])}
                      className="text-slate-500 hover:underline cursor-pointer"
                    >
                      Clear
                    </button>
                  </div>
                </div>
                {loadingThumbs ? (
                  <p className="text-xs text-slate-500 py-4">Rendering page previews...</p>
                ) : (
                  <div className="grid grid-cols-3 sm:grid-cols-5 md:grid-cols-6 gap-3 max-h-72 overflow-y-auto p-1">
                    {thumbs.map((t) => {
                      const active = selectedPages.includes(t.pageNumber);
                      return (
                        <button
                          key={t.pageNumber}
                          type="button"
                          onClick={() => togglePagePick(t.pageNumber)}
                          className={`relative rounded-lg border overflow-hidden text-left transition-all cursor-pointer ${
                            active
                              ? 'border-blue-600 ring-2 ring-blue-600/20'
                              : 'border-slate-200 dark:border-slate-700 opacity-60 hover:opacity-100'
                          }`}
                        >
                          <img src={t.dataUrl} alt={`Page ${t.pageNumber}`} className="w-full h-24 object-contain bg-white" />
                          <div className="px-2 py-1 text-[11px] font-mono bg-slate-50 dark:bg-slate-800 flex items-center justify-between text-slate-700 dark:text-slate-200">
                            <span>Pg {t.pageNumber}</span>
                            {active && <Check className="w-3 h-3 text-blue-600" />}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Right Action Column */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 p-5 flex flex-col justify-between gap-4">
            <div className="space-y-2">
              <h3 className="font-display text-sm font-semibold text-slate-950 dark:text-white">
                Conversion Summary
              </h3>
              <dl className="space-y-1.5 text-xs text-slate-600 dark:text-slate-400">
                <div className="flex justify-between">
                  <dt>Source files</dt>
                  <dd className="font-mono font-medium text-slate-900 dark:text-white tabular-nums">{files.length}</dd>
                </div>
                <div className="flex justify-between">
                  <dt>Detected pages</dt>
                  <dd className="font-mono font-medium text-slate-900 dark:text-white tabular-nums">{totalPages || '—'}</dd>
                </div>
                <div className="flex justify-between">
                  <dt>Target format</dt>
                  <dd className="font-mono font-medium text-blue-700 dark:text-blue-400">{target.toUpperCase()}</dd>
                </div>
                {isImageTarget && (
                  <div className="flex justify-between">
                    <dt>Resolution</dt>
                    <dd className="font-mono font-medium text-slate-900 dark:text-white tabular-nums">{dpi} DPI</dd>
                  </div>
                )}
              </dl>
            </div>

            <button
              type="button"
              onClick={handleConvert}
              disabled={processing}
              className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-blue-700 hover:bg-blue-800 px-5 py-3 text-sm font-semibold text-white transition-colors disabled:opacity-50 cursor-pointer"
            >
              <Play className="w-4 h-4" />
              {processing ? 'Converting...' : `Convert to ${target.toUpperCase()}`}
            </button>
          </div>
        </div>
      )}

      {processing && <ProgressPanel progress={progress} statusLabel={statusLabel || 'Converting PDF...'} />}

      {error && (
        <div role="alert" className="rounded-xl border border-rose-200 dark:border-rose-900/60 bg-rose-50 dark:bg-rose-950/40 p-4 flex items-start gap-3 text-sm text-rose-800 dark:text-rose-200">
          <AlertCircle className="w-5 h-5 text-rose-600 shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      )}

      {report && (
        <ResultDownloadPanel
          report={report}
          zipName={`pdf_to_${target}_outputs.zip`}
          onReset={() => {
            setReport(null);
            setFiles([]);
          }}
        />
      )}
    </div>
  );
};
