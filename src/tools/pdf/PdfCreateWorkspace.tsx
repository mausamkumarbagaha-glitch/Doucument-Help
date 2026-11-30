import React, { useEffect, useState } from 'react';
import { AlertCircle, FilePlus } from 'lucide-react';
import { marked } from 'marked';
import { PDFDocument } from 'pdf-lib';
import { ProgressPanel } from '../../components/ProgressPanel';
import { ResultDownloadPanel } from '../../components/ResultDownloadPanel';
import { UniversalUploader } from '../../components/UniversalUploader';
import { usePlatform } from '../../context/PlatformContext';
import { convertPptxToPdf, convertWordToPdf } from '../../services/documentService';
import { convertSpreadsheetFile } from '../../services/excelService';
import {
  createBlankPdf,
  createPdfFromImages,
  createPdfFromStructuredText,
  type PdfCreationOptions,
} from '../../services/pdfService';
import type { OutputFileResult, ProcessingReport, ToolDefinition } from '../../types/platform';
import { reportTelemetry, stripExt } from '../../utils/fileUtils';

export const PdfCreateWorkspace: React.FC<{ tool: ToolDefinition }> = ({ tool }) => {
  const { authToken } = usePlatform();
  const isBlank = tool.id === 'create-blank-pdf';
  const isTextInputMode = ['txt-to-pdf', 'html-to-pdf', 'markdown-to-pdf', 'csv-to-pdf'].includes(tool.id);

  const [files, setFiles] = useState<File[]>([]);
  const [rawText, setRawText] = useState('');
  const [options, setOptions] = useState<PdfCreationOptions>({
    pageSize: 'A4',
    customWidthMm: 210,
    customHeightMm: 297,
    orientation: 'portrait',
    marginPt: 36,
    imageFit: 'contain',
    backgroundColor: '#ffffff',
    addPageNumbers: true,
    documentTitle: '',
    blankPageCount: 3,
  });

  const [processing, setProcessing] = useState(false);
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [report, setReport] = useState<ProcessingReport | null>(null);

  useEffect(() => {
    setFiles([]);
    setReport(null);
    setError(null);
    setRawText('');
  }, [tool.id]);

  const htmlToLines = (html: string): string[] => {
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const lines: string[] = [];
    doc.body.querySelectorAll('h1,h2,h3,h4,p,li,tr,pre').forEach((el) => {
      const text = (el.textContent || '').trim();
      if (!text) return;
      if (/^H[1-3]$/.test(el.tagName)) lines.push(`# ${text}`);
      else lines.push(text);
    });
    if (lines.length === 0) {
      return (doc.body.textContent || '').split(/\r?\n/);
    }
    return lines;
  };

  const handleCreate = async () => {
    setProcessing(true);
    setProgress(10);
    setError(null);
    setReport(null);
    const started = Date.now();

    try {
      let result: ProcessingReport;

      if (isBlank) {
        result = await createBlankPdf(options);
        setProgress(100);
      } else if (
        ['image-to-pdf', 'jpg-to-pdf', 'png-to-pdf', 'webp-to-pdf', 'bmp-to-pdf', 'tiff-to-pdf'].includes(
          tool.id
        )
      ) {
        if (files.length === 0) throw new Error('Please upload one or more images.');
        result = await createPdfFromImages(files, options, setProgress);
      } else if (tool.id === 'word-to-pdf') {
        if (files.length === 0) throw new Error('Please upload a Word (.docx or .doc) file.');
        const outs: OutputFileResult[] = [];
        const warns: string[] = [];
        for (let i = 0; i < files.length; i++) {
          const r = await convertWordToPdf(files[i], options);
          outs.push(...r.outputs);
          if (r.warnings) warns.push(...r.warnings);
          setProgress(Math.round(((i + 1) / files.length) * 100));
        }
        result = { outputs: outs, warnings: Array.from(new Set(warns)) };
      } else if (tool.id === 'excel-to-pdf') {
        if (files.length === 0) throw new Error('Please upload an Excel or CSV file.');
        const outs: OutputFileResult[] = [];
        const warns: string[] = [];
        for (let i = 0; i < files.length; i++) {
          const r = await convertSpreadsheetFile(files[i], 'pdf');
          outs.push(...r.outputs);
          if (r.warnings) warns.push(...r.warnings);
          setProgress(Math.round(((i + 1) / files.length) * 100));
        }
        result = { outputs: outs, warnings: Array.from(new Set(warns)) };
      } else if (tool.id === 'pptx-to-pdf') {
        if (files.length === 0) throw new Error('Please upload a PowerPoint (.pptx) file.');
        result = await convertPptxToPdf(files[0]);
        setProgress(100);
      } else if (tool.id === 'multi-doc-to-pdf') {
        if (files.length === 0) throw new Error('Upload one or more supported files to bundle into a single PDF.');
        const merged = await PDFDocument.create();
        for (let i = 0; i < files.length; i++) {
          const f = files[i];
          const lower = f.name.toLowerCase();
          let subBlob: Blob;
          if (lower.endsWith('.pdf')) {
            subBlob = f;
          } else if (f.type.startsWith('image/')) {
            const imgRep = await createPdfFromImages([f], options);
            subBlob = imgRep.outputs[0].blob;
          } else if (lower.endsWith('.docx') || lower.endsWith('.doc')) {
            const wRep = await convertWordToPdf(f, options);
            subBlob = wRep.outputs[0].blob;
          } else if (lower.endsWith('.xlsx') || lower.endsWith('.xls') || lower.endsWith('.csv')) {
            const eRep = await convertSpreadsheetFile(f, 'pdf');
            subBlob = eRep.outputs[0].blob;
          } else {
            const txt = await f.text();
            const tOut = await createPdfFromStructuredText(stripExt(f.name), txt.split(/\r?\n/), options);
            subBlob = tOut.blob;
          }
          const subDoc = await PDFDocument.load(await subBlob.arrayBuffer());
          const copied = await merged.copyPages(subDoc, subDoc.getPageIndices());
          copied.forEach((p) => merged.addPage(p));
          setProgress(Math.round(((i + 1) / files.length) * 95));
        }
        const bytes = await merged.save();
        const blob = new Blob([bytes as BlobPart], { type: 'application/pdf' });
        setProgress(100);
        result = {
          outputs: [
            {
              id: 'multi_bundle_pdf',
              name: `${stripExt(options.documentTitle || 'bundled_documents')}.pdf`,
              blob,
              mimeType: 'application/pdf',
              size: blob.size,
            },
          ],
          stats: [
            { label: 'Source Files', value: String(files.length) },
            { label: 'Total PDF Pages', value: String(merged.getPageCount()) },
          ],
        };
      } else {
        // TXT, HTML, CSV, Markdown to PDF (from file OR pasted text)
        const sourceContent = files.length > 0 ? await files[0].text() : rawText;
        if (!sourceContent.trim()) {
          throw new Error('Upload a file or type/paste content into the editor below.');
        }
        let lines: string[] = [];
        if (tool.id === 'html-to-pdf') {
          lines = htmlToLines(sourceContent);
        } else if (tool.id === 'markdown-to-pdf') {
          const renderedHtml = await marked.parse(sourceContent);
          lines = htmlToLines(renderedHtml);
        } else if (tool.id === 'csv-to-pdf') {
          lines = sourceContent
            .split(/\r?\n/)
            .filter((l) => l.trim())
            .map((l) => l.split(',').map((c) => c.trim().replace(/^"|"$/g, '')).join('  |  '));
        } else {
          lines = sourceContent.split(/\r?\n/);
        }
        const baseName = files[0] ? stripExt(files[0].name) : stripExt(options.documentTitle || 'document');
        const out = await createPdfFromStructuredText(baseName, lines, options, `${baseName}.pdf`);
        setProgress(100);
        result = {
          outputs: [out],
          stats: [{ label: 'Lines Formatted', value: String(lines.length) }],
        };
      }

      setReport(result);
      void reportTelemetry(
        {
          toolId: tool.id,
          toolName: tool.name,
          fileName: files[0]?.name || 'created.pdf',
          success: true,
          durationMs: Date.now() - started,
        },
        authToken
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'PDF creation failed.';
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
      {!isBlank && (
        <UniversalUploader
          accept={tool.accept}
          acceptLabel={tool.acceptLabel}
          multiple={Boolean(tool.multiple)}
          allowReorder={Boolean(tool.multiple)}
          files={files}
          onFilesChange={(next) => {
            setFiles(next);
            setReport(null);
          }}
        />
      )}

      {isTextInputMode && files.length === 0 && (
        <div>
          <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
            Or paste / write {tool.id.replace('-to-pdf', '').toUpperCase()} content directly
          </label>
          <textarea
            rows={7}
            value={rawText}
            onChange={(e) => setRawText(e.target.value)}
            placeholder={
              tool.id === 'markdown-to-pdf'
                ? '# Quarterly Report\n\n- Revenue grew 18%\n- Customer retention reached 96%'
                : tool.id === 'html-to-pdf'
                ? '<h1>Invoice #1042</h1><p>Issued to Acme Corp.</p>'
                : 'Enter your document text here...'
            }
            className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 p-3.5 text-sm font-mono text-slate-900 dark:text-slate-100"
          />
        </div>
      )}

      {/* PDF Page Layout Settings */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 p-5 space-y-4">
        <h3 className="font-display text-sm font-semibold text-slate-950 dark:text-white">
          Page Layout & Document Settings
        </h3>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
              Page Size
            </label>
            <select
              value={options.pageSize}
              onChange={(e) => setOptions({ ...options, pageSize: e.target.value as PdfCreationOptions['pageSize'] })}
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm text-slate-900 dark:text-white"
            >
              <option value="A4">A4 (210 × 297 mm)</option>
              <option value="A3">A3 (297 × 420 mm)</option>
              <option value="A5">A5 (148 × 210 mm)</option>
              <option value="Letter">US Letter (8.5 × 11 in)</option>
              <option value="Legal">US Legal (8.5 × 14 in)</option>
              <option value="Custom">Custom Dimensions (mm)</option>
            </select>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
              Orientation
            </label>
            <select
              value={options.orientation}
              onChange={(e) => setOptions({ ...options, orientation: e.target.value as 'portrait' | 'landscape' })}
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm text-slate-900 dark:text-white"
            >
              <option value="portrait">Portrait</option>
              <option value="landscape">Landscape</option>
            </select>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
              Page Margins (pt)
            </label>
            <input
              type="number"
              min={0}
              max={120}
              value={options.marginPt}
              onChange={(e) => setOptions({ ...options, marginPt: Number(e.target.value) })}
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm font-mono text-slate-900 dark:text-white"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
              Image Fit
            </label>
            <select
              value={options.imageFit}
              onChange={(e) => setOptions({ ...options, imageFit: e.target.value as PdfCreationOptions['imageFit'] })}
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm text-slate-900 dark:text-white"
            >
              <option value="contain">Fit Inside Page</option>
              <option value="cover">Fill Full Page</option>
              <option value="original">Original Dimensions</option>
            </select>
          </div>

          {options.pageSize === 'Custom' && (
            <>
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Width (mm)
                </label>
                <input
                  type="number"
                  min={50}
                  max={1000}
                  value={options.customWidthMm}
                  onChange={(e) => setOptions({ ...options, customWidthMm: Number(e.target.value) })}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Height (mm)
                </label>
                <input
                  type="number"
                  min={50}
                  max={1000}
                  value={options.customHeightMm}
                  onChange={(e) => setOptions({ ...options, customHeightMm: Number(e.target.value) })}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm font-mono"
                />
              </div>
            </>
          )}

          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
              Document Title
            </label>
            <input
              type="text"
              value={options.documentTitle}
              onChange={(e) => setOptions({ ...options, documentTitle: e.target.value })}
              placeholder="Optional PDF title"
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm text-slate-900 dark:text-white"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
              Background Color
            </label>
            <div className="flex items-center gap-2">
              <input
                type="color"
                value={options.backgroundColor}
                onChange={(e) => setOptions({ ...options, backgroundColor: e.target.value })}
                className="h-9 w-12 rounded border border-slate-300 dark:border-slate-700 cursor-pointer"
              />
              <span className="font-mono text-xs text-slate-600 dark:text-slate-400">{options.backgroundColor}</span>
            </div>
          </div>

          {isBlank && (
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Number of Blank Pages
              </label>
              <input
                type="number"
                min={1}
                max={200}
                value={options.blankPageCount}
                onChange={(e) => setOptions({ ...options, blankPageCount: Number(e.target.value) })}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm font-mono"
              />
            </div>
          )}

          <div className="flex items-end pb-1.5">
            <label className="inline-flex items-center gap-2 text-sm text-slate-700 dark:text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={options.addPageNumbers}
                onChange={(e) => setOptions({ ...options, addPageNumbers: e.target.checked })}
                className="rounded border-slate-300 accent-blue-700"
              />
              Add page numbers
            </label>
          </div>
        </div>

        <div className="pt-2 flex justify-end">
          <button
            type="button"
            onClick={handleCreate}
            disabled={processing}
            className="inline-flex items-center gap-2 rounded-lg bg-blue-700 hover:bg-blue-800 px-5 py-2.5 text-sm font-semibold text-white transition-colors disabled:opacity-50 cursor-pointer"
          >
            <FilePlus className="w-4 h-4" />
            {processing ? 'Building PDF...' : 'Generate PDF'}
          </button>
        </div>
      </div>

      {processing && <ProgressPanel progress={progress} statusLabel="Generating PDF document..." />}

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
          }}
        />
      )}
    </div>
  );
};
