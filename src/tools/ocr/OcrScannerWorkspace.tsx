import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Camera,
  Copy,
  Download,
  FileText,
  PenLine,
  ScanText,
  StopCircle,
} from 'lucide-react';
import { ProgressPanel } from '../../components/ProgressPanel';
import { UniversalUploader } from '../../components/UniversalUploader';
import { usePlatform } from '../../context/PlatformContext';
import { loadImageElement } from '../../services/imageService';
import {
  createSearchablePdfFromPages,
  exportOcrToDocx,
  OCR_LANGUAGES,
  preprocessScanCanvas,
  runHandwritingOcr,
  runPrintedOcr,
  type OcrWordBox,
  type ScanPreprocessOptions,
} from '../../services/ocrService';
import { loadPdfJsDocument, renderPdfPageToCanvas } from '../../services/pdfService';
import type { ToolDefinition } from '../../types/platform';
import { downloadBlob, reportTelemetry } from '../../utils/fileUtils';

interface ScannedPageItem {
  id: string;
  name: string;
  canvas: HTMLCanvasElement;
  previewUrl: string;
  text: string;
  confidence: number;
  words: OcrWordBox[];
}

export const OcrScannerWorkspace: React.FC<{ tool: ToolDefinition }> = ({ tool }) => {
  const { authToken } = usePlatform();
  const [files, setFiles] = useState<File[]>([]);
  const [ocrMode, setOcrMode] = useState<'printed' | 'handwriting'>('printed');
  const [language, setLanguage] = useState('eng');

  const [scanOpts, setScanOpts] = useState<ScanPreprocessOptions>({
    deskewDeg: 0,
    removeShadows: false,
    enhanceContrast: true,
    blackAndWhite: false,
    autoCrop: false,
  });

  // Camera capture
  const videoRef = useRef<HTMLVideoElement>(null);
  const [cameraActive, setCameraActive] = useState(false);
  const streamRef = useRef<MediaStream | null>(null);

  const [scannedPages, setScannedPages] = useState<ScannedPageItem[]>([]);
  const [extractedText, setExtractedText] = useState('');
  const [avgConfidence, setAvgConfidence] = useState<number | null>(null);
  const [ocrWarning, setOcrWarning] = useState<string | null>(null);

  const [processing, setProcessing] = useState(false);
  const [progress, setProgress] = useState(0);
  const [statusLabel, setStatusLabel] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const stopCamera = () => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    setCameraActive(false);
  };

  useEffect(() => {
    return () => stopCamera();
  }, []);

  const startCamera = async () => {
    setError(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'environment', width: { ideal: 1600 }, height: { ideal: 1200 } },
      });
      streamRef.current = stream;
      setCameraActive(true);
      setTimeout(() => {
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          void videoRef.current.play();
        }
      }, 60);
    } catch {
      setError('Camera access was denied or unavailable on this device. You can still upload images or scanned PDFs.');
    }
  };

  const captureFromCamera = () => {
    const video = videoRef.current;
    if (!video || !video.videoWidth) return;
    const raw = document.createElement('canvas');
    raw.width = video.videoWidth;
    raw.height = video.videoHeight;
    raw.getContext('2d')!.drawImage(video, 0, 0);
    const enhanced = preprocessScanCanvas(raw, scanOpts);
    const item: ScannedPageItem = {
      id: `cam_${Date.now()}`,
      name: `Camera_Scan_${scannedPages.length + 1}.jpg`,
      canvas: enhanced,
      previewUrl: enhanced.toDataURL('image/jpeg', 0.85),
      text: '',
      confidence: 0,
      words: [],
    };
    setScannedPages((prev) => [...prev, item]);
  };

  const buildCanvasesFromUploads = async (): Promise<ScannedPageItem[]> => {
    const list: ScannedPageItem[] = [...scannedPages];
    for (const file of files) {
      if (file.name.toLowerCase().endsWith('.pdf') || file.type === 'application/pdf') {
        const ab = await file.arrayBuffer();
        const doc = await loadPdfJsDocument(ab);
        const maxPages = Math.min(doc.numPages, 25);
        for (let p = 1; p <= maxPages; p++) {
          const rendered = await renderPdfPageToCanvas(doc, p, 2.0);
          const processed = preprocessScanCanvas(rendered, scanOpts);
          list.push({
            id: `${file.name}_p${p}_${Date.now()}`,
            name: `${file.name} — Page ${p}`,
            canvas: processed,
            previewUrl: processed.toDataURL('image/jpeg', 0.8),
            text: '',
            confidence: 0,
            words: [],
          });
        }
      } else {
        const img = await loadImageElement(file);
        const processed = preprocessScanCanvas(img, scanOpts);
        list.push({
          id: `${file.name}_${Date.now()}`,
          name: file.name,
          canvas: processed,
          previewUrl: processed.toDataURL('image/jpeg', 0.85),
          text: '',
          confidence: 0,
          words: [],
        });
      }
    }
    return list;
  };

  const handleRunOcr = async () => {
    if (files.length === 0 && scannedPages.length === 0) {
      setError('Upload an image or scanned PDF, or capture a page with your camera first.');
      return;
    }
    setProcessing(true);
    setProgress(5);
    setError(null);
    setOcrWarning(null);
    const started = Date.now();

    try {
      setStatusLabel('Preparing & enhancing scanned pages...');
      const pages = files.length > 0 ? await buildCanvasesFromUploads() : scannedPages;
      if (files.length > 0) setFiles([]);

      const updated: ScannedPageItem[] = [];
      const warnings: string[] = [];
      let confSum = 0;
      let confCount = 0;

      for (let i = 0; i < pages.length; i++) {
        const page = pages[i];
        setStatusLabel(
          ocrMode === 'printed'
            ? `Running Printed-Text OCR (${language}) on page ${i + 1}/${pages.length}...`
            : `Transcribing Handwriting (AI Vision) on page ${i + 1}/${pages.length}...`
        );

        if (ocrMode === 'printed') {
          const res = await runPrintedOcr(page.canvas, language, (pct, st) => {
            const overall = Math.round(((i + pct / 100) / pages.length) * 100);
            setProgress(overall);
            setStatusLabel(`Page ${i + 1}/${pages.length} · ${st}`);
          });
          updated.push({ ...page, text: res.text, confidence: res.confidence, words: res.words });
          if (res.confidence > 0) {
            confSum += res.confidence;
            confCount += 1;
          }
          if (res.warning) warnings.push(res.warning);
        } else {
          const blob = await new Promise<Blob>((resolve, reject) =>
            page.canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Image export failed'))), 'image/jpeg', 0.9)
          );
          const res = await runHandwritingOcr(blob, `${page.name}.jpg`, language);
          updated.push({ ...page, text: res.text, confidence: 0, words: [] });
          if (res.warning) warnings.push(res.warning);
          setProgress(Math.round(((i + 1) / pages.length) * 100));
        }
      }

      setScannedPages(updated);
      const joined = updated
        .map((p, idx) => (updated.length > 1 ? `--- Page ${idx + 1}: ${p.name} ---\n${p.text}` : p.text))
        .join('\n\n');
      setExtractedText(joined);
      setAvgConfidence(confCount > 0 ? Math.round(confSum / confCount) : null);
      if (warnings.length > 0) setOcrWarning(Array.from(new Set(warnings)).join(' '));

      void reportTelemetry(
        {
          toolId: tool.id,
          toolName: ocrMode === 'printed' ? 'Printed OCR' : 'Handwriting Recognition',
          fileName: updated[0]?.name || 'scan',
          success: true,
          durationMs: Date.now() - started,
        },
        authToken
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'OCR processing failed.');
    } finally {
      setProcessing(false);
    }
  };

  const handleDownloadTxt = () => {
    const blob = new Blob([extractedText], { type: 'text/plain;charset=utf-8' });
    downloadBlob(blob, 'ocr_extracted_text.txt');
  };

  const handleDownloadDocx = async () => {
    const out = await exportOcrToDocx(extractedText, 'OCR_Document');
    downloadBlob(out.blob, out.name);
  };

  const handleDownloadSearchablePdf = async () => {
    if (scannedPages.length === 0) return;
    setProcessing(true);
    setStatusLabel('Embedding searchable text layer into PDF...');
    setProgress(55);
    try {
      const out = await createSearchablePdfFromPages(
        scannedPages.map((p) => ({ canvas: p.canvas, text: p.text || extractedText, words: p.words })),
        'searchable_document.pdf'
      );
      setProgress(100);
      downloadBlob(out.blob, out.name);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to build searchable PDF.');
    } finally {
      setProcessing(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Mode selector clearly distinguishing Printed OCR vs Handwriting */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <button
          type="button"
          onClick={() => setOcrMode('printed')}
          className={`rounded-xl border p-4 text-left transition-colors cursor-pointer ${
            ocrMode === 'printed'
              ? 'border-blue-600 bg-blue-50/70 dark:bg-blue-950/30'
              : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950'
          }`}
        >
          <div className="flex items-center gap-2 font-display text-sm font-semibold text-slate-950 dark:text-white">
            <ScanText className="w-4 h-4 text-blue-600" />
            Printed-Text OCR (Local · Tesseract.js)
          </div>
          <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">
            Runs 100% locally in your browser with word bounding boxes, confidence scores, and searchable PDF output.
          </p>
        </button>

        <button
          type="button"
          onClick={() => setOcrMode('handwriting')}
          className={`rounded-xl border p-4 text-left transition-colors cursor-pointer ${
            ocrMode === 'handwriting'
              ? 'border-blue-600 bg-blue-50/70 dark:bg-blue-950/30'
              : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950'
          }`}
        >
          <div className="flex items-center gap-2 font-display text-sm font-semibold text-slate-950 dark:text-white">
            <PenLine className="w-4 h-4 text-violet-600" />
            Handwriting Recognition (Server · Gemini Vision)
          </div>
          <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">
            Dedicated vision model for cursive and handwritten notes. Marks illegible words as [unclear] without guessing.
          </p>
        </button>
      </div>

      {/* Upload OR Live Camera Capture */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        <div className="lg:col-span-2">
          <UniversalUploader
            accept="image/*,.pdf,application/pdf"
            acceptLabel="JPG, PNG, WebP, BMP, or Scanned PDFs"
            multiple
            files={files}
            onFilesChange={setFiles}
          />
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 p-4 flex flex-col justify-between gap-3">
          <div>
            <h3 className="font-display text-sm font-semibold text-slate-950 dark:text-white flex items-center gap-2">
              <Camera className="w-4 h-4 text-blue-600" />
              Live Camera Document Scanner
            </h3>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              Capture multiple pages from your webcam or mobile camera directly into the scan queue.
            </p>
          </div>

          {cameraActive ? (
            <div className="space-y-2">
              <video ref={videoRef} playsInline muted className="w-full rounded-lg border border-slate-300 bg-black aspect-[4/3] object-cover" />
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={captureFromCamera}
                  className="flex-1 rounded-lg bg-blue-700 hover:bg-blue-800 py-2 text-xs font-semibold text-white cursor-pointer"
                >
                  Capture Page
                </button>
                <button
                  type="button"
                  onClick={stopCamera}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-2 text-xs font-medium cursor-pointer"
                >
                  <StopCircle className="w-3.5 h-3.5" /> Stop
                </button>
              </div>
            </div>
          ) : (
            <button
              type="button"
              onClick={startCamera}
              className="w-full inline-flex items-center justify-center gap-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 py-2.5 text-sm font-medium text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              <Camera className="w-4 h-4 text-blue-600" />
              Open Camera Scanner
            </button>
          )}
        </div>
      </div>

      {/* Scanner Preprocessing & OCR Settings */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 p-5 space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 items-end">
          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
              Document Language
            </label>
            <select
              value={language}
              onChange={(e) => setLanguage(e.target.value)}
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm"
            >
              {OCR_LANGUAGES.map((l) => (
                <option key={l.code} value={l.code}>{l.label}</option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
              Deskew Angle ({scanOpts.deskewDeg}°)
            </label>
            <input
              type="range"
              min={-15}
              max={15}
              step={0.5}
              value={scanOpts.deskewDeg}
              onChange={(e) => setScanOpts({ ...scanOpts, deskewDeg: Number(e.target.value) })}
              className="w-full accent-blue-700"
            />
          </div>

          <div className="lg:col-span-2 flex flex-wrap gap-4 text-xs text-slate-700 dark:text-slate-300 pb-1">
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input type="checkbox" checked={scanOpts.removeShadows} onChange={(e) => setScanOpts({ ...scanOpts, removeShadows: e.target.checked })} className="accent-blue-700" />
              Remove Shadows
            </label>
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input type="checkbox" checked={scanOpts.enhanceContrast} onChange={(e) => setScanOpts({ ...scanOpts, enhanceContrast: e.target.checked })} className="accent-blue-700" />
              Enhance Scan
            </label>
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input type="checkbox" checked={scanOpts.blackAndWhite} onChange={(e) => setScanOpts({ ...scanOpts, blackAndWhite: e.target.checked })} className="accent-blue-700" />
              B&W Document Filter
            </label>
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input type="checkbox" checked={scanOpts.autoCrop} onChange={(e) => setScanOpts({ ...scanOpts, autoCrop: e.target.checked })} className="accent-blue-700" />
              Auto-Crop Margins
            </label>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={handleRunOcr}
            disabled={processing || (files.length === 0 && scannedPages.length === 0)}
            className="inline-flex items-center gap-2 rounded-lg bg-blue-700 hover:bg-blue-800 px-5 py-2.5 text-sm font-semibold text-white disabled:opacity-50 cursor-pointer"
          >
            <ScanText className="w-4 h-4" />
            {ocrMode === 'printed' ? 'Run Printed-Text OCR' : 'Transcribe Handwriting'}
          </button>

          {scannedPages.length > 0 && (
            <button
              type="button"
              onClick={handleDownloadSearchablePdf}
              disabled={processing}
              className="inline-flex items-center gap-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-4 py-2.5 text-sm font-medium text-slate-800 dark:text-slate-100 cursor-pointer"
            >
              <Download className="w-4 h-4 text-blue-600" />
              Export Searchable PDF ({scannedPages.length} {scannedPages.length === 1 ? 'page' : 'pages'})
            </button>
          )}
        </div>
      </div>

      {/* Multi-page scan queue */}
      {scannedPages.length > 0 && (
        <div className="space-y-2">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>Scanned Queue ({scannedPages.length} pages)</span>
            <button type="button" onClick={() => setScannedPages([])} className="text-rose-600 hover:underline cursor-pointer">
              Clear queue
            </button>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-6 gap-3">
            {scannedPages.map((p, idx) => (
              <div key={p.id} className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 overflow-hidden">
                <img src={p.previewUrl} alt={p.name} className="w-full h-24 object-contain bg-slate-50" />
                <div className="px-2 py-1 text-[11px] font-mono text-slate-600 dark:text-slate-300 flex justify-between">
                  <span>Pg {idx + 1}</span>
                  {p.confidence > 0 && <span>{p.confidence}%</span>}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {processing && <ProgressPanel progress={progress} statusLabel={statusLabel || 'Running OCR...'} />}

      {ocrWarning && (
        <div className="rounded-xl border border-amber-200 dark:border-amber-900/60 bg-amber-50/70 dark:bg-amber-950/20 p-3.5 text-xs text-amber-900 dark:text-amber-200 flex items-start gap-2.5">
          <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
          <span>{ocrWarning}</span>
        </div>
      )}

      {error && (
        <div role="alert" className="rounded-xl border border-rose-200 dark:border-rose-900/60 bg-rose-50 dark:bg-rose-950/40 p-4 flex items-start gap-3 text-sm text-rose-800 dark:text-rose-200">
          <AlertCircle className="w-5 h-5 text-rose-600 shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      )}

      {/* Editable Extracted Text Output & Downloads */}
      {extractedText && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900">
            <div className="text-xs text-slate-600 dark:text-slate-300 font-medium">
              Editable Extracted Text
              {avgConfidence !== null && (
                <span className="ml-2 font-mono text-emerald-700 dark:text-emerald-400">
                  · Mean Confidence: {avgConfidence}%
                </span>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={async () => {
                  await navigator.clipboard.writeText(extractedText);
                  setCopied(true);
                  setTimeout(() => setCopied(false), 2000);
                }}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-1.5 text-xs font-medium cursor-pointer"
              >
                <Copy className="w-3.5 h-3.5" /> {copied ? 'Copied' : 'Copy'}
              </button>
              <button
                type="button"
                onClick={handleDownloadTxt}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-1.5 text-xs font-medium cursor-pointer"
              >
                <FileText className="w-3.5 h-3.5" /> TXT
              </button>
              <button
                type="button"
                onClick={handleDownloadDocx}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-1.5 text-xs font-medium cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" /> DOCX
              </button>
              <button
                type="button"
                onClick={handleDownloadSearchablePdf}
                className="inline-flex items-center gap-1 rounded-lg bg-blue-700 hover:bg-blue-800 px-3.5 py-1.5 text-xs font-semibold text-white cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" /> Searchable PDF
              </button>
            </div>
          </div>
          <textarea
            rows={12}
            value={extractedText}
            onChange={(e) => setExtractedText(e.target.value)}
            className="w-full p-4 text-sm font-mono text-slate-900 dark:text-slate-100 bg-transparent focus:outline-none"
          />
        </div>
      )}
    </div>
  );
};
