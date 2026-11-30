import React, { useEffect, useState } from 'react';
import { AlertCircle, Play } from 'lucide-react';
import { ProgressPanel } from '../../components/ProgressPanel';
import { ResultDownloadPanel } from '../../components/ResultDownloadPanel';
import { UniversalUploader } from '../../components/UniversalUploader';
import { usePlatform } from '../../context/PlatformContext';
import {
  convertPptxToImages,
  convertPptxToPdf,
  createPptxFromImages,
  extractMediaFromOfficeFile,
  mergePptxFiles,
  parsePptxSlides,
  splitPptxFile,
  type ParsedPptxSlide,
} from '../../services/documentService';
import type { ProcessingReport, ToolDefinition } from '../../types/platform';
import { reportTelemetry } from '../../utils/fileUtils';

type PptAction =
  | 'pptx-to-pdf'
  | 'pptx-to-images'
  | 'images-to-pptx'
  | 'extract-media'
  | 'merge-pptx'
  | 'split-pptx';

export const PowerPointWorkspace: React.FC<{ tool: ToolDefinition }> = ({ tool }) => {
  const { authToken } = usePlatform();
  const [files, setFiles] = useState<File[]>([]);
  const [action, setAction] = useState<PptAction>('pptx-to-pdf');
  const [slidesPreview, setSlidesPreview] = useState<ParsedPptxSlide[]>([]);
  const [imgFormat, setImgFormat] = useState<'png' | 'jpg'>('png');
  const [deckTitle, setDeckTitle] = useState('DocuMaster Presentation');
  const [slidesPerDeck, setSlidesPerDeck] = useState(3);

  const [processing, setProcessing] = useState(false);
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [report, setReport] = useState<ProcessingReport | null>(null);

  useEffect(() => {
    let active = true;
    if (files.length === 0 || action === 'images-to-pptx') {
      setSlidesPreview([]);
      return;
    }
    if (files[0].name.toLowerCase().endsWith('.pptx')) {
      parsePptxSlides(files[0])
        .then((s) => {
          if (active) setSlidesPreview(s);
        })
        .catch(() => {
          if (active) setSlidesPreview([]);
        });
    }
    return () => {
      active = false;
    };
  }, [files, action]);

  const handleRun = async () => {
    if (files.length === 0) {
      setError('Upload a presentation or image files first.');
      return;
    }
    setProcessing(true);
    setProgress(35);
    setError(null);
    setReport(null);
    const started = Date.now();
    try {
      let res: ProcessingReport;
      if (action === 'pptx-to-pdf') {
        res = await convertPptxToPdf(files[0]);
      } else if (action === 'pptx-to-images') {
        res = await convertPptxToImages(files[0], imgFormat);
      } else if (action === 'images-to-pptx') {
        res = await createPptxFromImages(files, deckTitle);
      } else if (action === 'extract-media') {
        res = await extractMediaFromOfficeFile(files[0], 'ppt/media/');
      } else if (action === 'merge-pptx') {
        res = await mergePptxFiles(files);
      } else {
        res = await splitPptxFile(files[0], slidesPerDeck);
      }
      setProgress(100);
      setReport(res);
      void reportTelemetry(
        { toolId: tool.id, toolName: `PowerPoint: ${action}`, fileName: files[0].name, success: true, durationMs: Date.now() - started },
        authToken
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'PowerPoint operation failed.');
    } finally {
      setProcessing(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap gap-2">
        {(
          [
            ['pptx-to-pdf', 'PPTX to PDF'],
            ['pptx-to-images', 'PPTX to Slide Images'],
            ['images-to-pptx', 'Images to PowerPoint (PPTX)'],
            ['extract-media', 'Extract Slide Images'],
            ['merge-pptx', 'Merge Presentations'],
            ['split-pptx', 'Split Presentation'],
          ] as Array<[PptAction, string]>
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => {
              setAction(id);
              setFiles([]);
              setReport(null);
              setError(null);
            }}
            className={`rounded-lg px-3.5 py-2 text-xs font-semibold cursor-pointer ${
              action === id
                ? 'bg-slate-900 dark:bg-blue-600 text-white'
                : 'bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      <UniversalUploader
        accept={action === 'images-to-pptx' ? 'image/*' : '.pptx'}
        acceptLabel={action === 'images-to-pptx' ? 'Images (JPG, PNG, WebP)' : 'PowerPoint Presentations (.pptx)'}
        multiple={action === 'images-to-pptx' || action === 'merge-pptx'}
        allowReorder={action === 'images-to-pptx' || action === 'merge-pptx'}
        files={files}
        onFilesChange={(next) => {
          setFiles(next);
          setReport(null);
        }}
      />

      {files.length > 0 && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 p-4 flex flex-wrap items-end justify-between gap-4">
          {action === 'pptx-to-images' && (
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Slide Image Format</label>
              <select value={imgFormat} onChange={(e) => setImgFormat(e.target.value as 'png' | 'jpg')} className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-sm">
                <option value="png">PNG (1280 × 720)</option>
                <option value="jpg">JPG (1280 × 720)</option>
              </select>
            </div>
          )}
          {action === 'images-to-pptx' && (
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Presentation Title</label>
              <input type="text" value={deckTitle} onChange={(e) => setDeckTitle(e.target.value)} className="w-64 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-sm" />
            </div>
          )}
          {action === 'split-pptx' && (
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Slides per Split Deck</label>
              <input type="number" min={1} max={50} value={slidesPerDeck} onChange={(e) => setSlidesPerDeck(Number(e.target.value))} className="w-32 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-sm font-mono" />
            </div>
          )}
          <button
            type="button"
            onClick={handleRun}
            disabled={processing}
            className="inline-flex items-center gap-2 rounded-lg bg-blue-700 hover:bg-blue-800 px-5 py-2.5 text-sm font-semibold text-white cursor-pointer"
          >
            <Play className="w-4 h-4" /> Process Presentation
          </button>
        </div>
      )}

      {/* Presentation Slide Preview Grid */}
      {slidesPreview.length > 0 && (
        <div className="space-y-3">
          <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
            Presentation Preview ({slidesPreview.length} slides)
          </h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {slidesPreview.map((s) => (
              <div key={s.slideNumber} className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 p-4 space-y-2">
                <p className="text-[11px] font-mono text-slate-400">Slide {s.slideNumber}</p>
                <h4 className="font-display text-sm font-semibold text-slate-900 dark:text-white">{s.title}</h4>
                <ul className="space-y-1 text-xs text-slate-600 dark:text-slate-400 list-disc list-inside">
                  {s.bodyLines.slice(0, 5).map((l, i) => (
                    <li key={i} className="truncate">{l}</li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </div>
      )}

      {processing && <ProgressPanel progress={progress} statusLabel="Processing presentation..." />}

      {error && (
        <div role="alert" className="rounded-xl border border-rose-200 dark:border-rose-900/60 bg-rose-50 dark:bg-rose-950/40 p-4 flex items-start gap-3 text-sm text-rose-800 dark:text-rose-200">
          <AlertCircle className="w-5 h-5 text-rose-600 shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      )}

      {report && <ResultDownloadPanel report={report} zipName="presentation_outputs.zip" onReset={() => setReport(null)} />}
    </div>
  );
};
