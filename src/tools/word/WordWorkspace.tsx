import React, { useState } from 'react';
import { AlertCircle, Play } from 'lucide-react';
import { ProgressPanel } from '../../components/ProgressPanel';
import { ResultDownloadPanel } from '../../components/ResultDownloadPanel';
import { UniversalUploader } from '../../components/UniversalUploader';
import { usePlatform } from '../../context/PlatformContext';
import {
  compareWordDocuments,
  convertSourceToDocx,
  convertWordToPdf,
  extractMediaFromOfficeFile,
  extractWordContent,
  mergeWordDocuments,
  removeDuplicateParagraphsWord,
  splitWordDocument,
} from '../../services/documentService';
import type { ProcessingReport, ToolDefinition } from '../../types/platform';
import { reportTelemetry, stripExt } from '../../utils/fileUtils';

type WordAction =
  | 'docx-to-pdf'
  | 'docx-to-txt'
  | 'docx-to-html'
  | 'docx-to-md'
  | 'to-docx'
  | 'extract-images'
  | 'count-words'
  | 'remove-dupes'
  | 'merge-word'
  | 'split-word'
  | 'compare-word';

export const WordWorkspace: React.FC<{ tool: ToolDefinition }> = ({ tool }) => {
  const { authToken } = usePlatform();
  const [files, setFiles] = useState<File[]>([]);
  const [action, setAction] = useState<WordAction>(() =>
    tool.id === 'word-utilities' ? 'merge-word' : 'docx-to-pdf'
  );
  const [splitParas, setSplitParas] = useState(15);
  const [processing, setProcessing] = useState(false);
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [report, setReport] = useState<ProcessingReport | null>(null);
  const [compareRes, setCompareRes] = useState<Awaited<ReturnType<typeof compareWordDocuments>> | null>(null);
  const [wordStats, setWordStats] = useState<{ words: number; chars: number; paras: number; readMin: number; preview: string } | null>(null);

  const handleRun = async () => {
    if (files.length === 0) {
      setError('Please upload at least one file.');
      return;
    }
    setProcessing(true);
    setProgress(25);
    setError(null);
    setReport(null);
    setCompareRes(null);
    setWordStats(null);
    const started = Date.now();

    try {
      if (action === 'docx-to-pdf') {
        const res = await convertWordToPdf(files[0]);
        setReport(res);
      } else if (action === 'docx-to-txt' || action === 'docx-to-html' || action === 'docx-to-md') {
        const content = await extractWordContent(files[0]);
        const ext = action === 'docx-to-txt' ? 'txt' : action === 'docx-to-html' ? 'html' : 'md';
        const data = action === 'docx-to-txt' ? content.text : action === 'docx-to-html' ? content.html : content.markdown;
        const mime = ext === 'html' ? 'text/html' : ext === 'md' ? 'text/markdown' : 'text/plain';
        const blob = new Blob([data], { type: `${mime};charset=utf-8` });
        setReport({
          outputs: [
            {
              id: `word_${ext}`,
              name: `${stripExt(files[0].name)}.${ext}`,
              blob,
              mimeType: mime,
              size: blob.size,
              previewText: data.slice(0, 6000),
            },
          ],
          warnings: content.warnings,
          stats: [{ label: 'Characters', value: String(data.length) }],
        });
      } else if (action === 'to-docx') {
        const res = await convertSourceToDocx(files[0]);
        setReport(res);
      } else if (action === 'extract-images') {
        const res = await extractMediaFromOfficeFile(files[0], 'word/media/');
        setReport(res);
      } else if (action === 'count-words') {
        const { text } = await extractWordContent(files[0]);
        const words = text.split(/\s+/).filter(Boolean).length;
        const paras = text.split(/\r?\n/).filter((l) => l.trim()).length;
        setWordStats({
          words,
          chars: text.length,
          paras,
          readMin: Math.max(1, Math.ceil(words / 220)),
          preview: text.slice(0, 3000),
        });
      } else if (action === 'remove-dupes') {
        const res = await removeDuplicateParagraphsWord(files[0]);
        setReport(res);
      } else if (action === 'merge-word') {
        const res = await mergeWordDocuments(files);
        setReport(res);
      } else if (action === 'split-word') {
        const res = await splitWordDocument(files[0], splitParas);
        setReport(res);
      } else if (action === 'compare-word') {
        if (files.length < 2) throw new Error('Upload 2 Word documents to compare.');
        const diff = await compareWordDocuments(files[0], files[1]);
        setCompareRes(diff);
      }
      setProgress(100);
      void reportTelemetry(
        { toolId: tool.id, toolName: `Word: ${action}`, fileName: files[0].name, success: true, durationMs: Date.now() - started },
        authToken
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Word processing failed.');
    } finally {
      setProcessing(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2">
        {(
          [
            ['docx-to-pdf', 'DOCX/DOC to PDF'],
            ['docx-to-txt', 'DOCX to TXT'],
            ['docx-to-html', 'DOCX to HTML'],
            ['docx-to-md', 'DOCX to Markdown'],
            ['to-docx', 'TXT / HTML / RTF to DOCX'],
            ['merge-word', 'Merge Word Docs'],
            ['split-word', 'Split Word Doc'],
            ['extract-images', 'Extract Embedded Images'],
            ['compare-word', 'Compare 2 Word Docs'],
            ['remove-dupes', 'Remove Duplicate Paragraphs'],
            ['count-words', 'Word & Character Counter'],
          ] as Array<[WordAction, string]>
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => {
              setAction(id);
              setReport(null);
              setCompareRes(null);
              setWordStats(null);
              setError(null);
            }}
            className={`rounded-lg px-3 py-2 text-xs font-medium text-left transition-colors cursor-pointer ${
              action === id
                ? 'bg-slate-900 dark:bg-blue-600 text-white'
                : 'bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:border-blue-500'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      <UniversalUploader
        accept={action === 'to-docx' ? '.txt,.html,.htm,.rtf' : '.docx,.doc'}
        acceptLabel={action === 'to-docx' ? 'TXT, HTML, RTF' : 'Word Documents (.docx, .doc)'}
        multiple={action === 'merge-word' || action === 'compare-word'}
        allowReorder={action === 'merge-word'}
        files={files}
        onFilesChange={(next) => {
          setFiles(next);
          setReport(null);
        }}
      />

      {files.length > 0 && (
        <div className="flex flex-wrap items-end justify-between gap-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 p-4">
          {action === 'split-word' ? (
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Paragraphs per Split Document
              </label>
              <input
                type="number"
                min={1}
                max={200}
                value={splitParas}
                onChange={(e) => setSplitParas(Number(e.target.value))}
                className="w-40 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-sm font-mono"
              />
            </div>
          ) : (
            <p className="text-xs text-slate-500 dark:text-slate-400">
              All Word document operations run locally in your browser via Mammoth.js, docx, and JSZip.
            </p>
          )}
          <button
            type="button"
            onClick={handleRun}
            disabled={processing}
            className="inline-flex items-center gap-2 rounded-lg bg-blue-700 hover:bg-blue-800 px-5 py-2.5 text-sm font-semibold text-white cursor-pointer"
          >
            <Play className="w-4 h-4" /> Process Document
          </button>
        </div>
      )}

      {wordStats && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 overflow-hidden">
          <div className="grid grid-cols-2 sm:grid-cols-4 divide-x divide-slate-200 dark:divide-slate-800 border-b border-slate-200 dark:border-slate-800">
            <div className="p-4"><p className="text-xs text-slate-500">Words</p><p className="font-mono text-lg font-bold tabular-nums">{wordStats.words.toLocaleString()}</p></div>
            <div className="p-4"><p className="text-xs text-slate-500">Characters</p><p className="font-mono text-lg font-bold tabular-nums">{wordStats.chars.toLocaleString()}</p></div>
            <div className="p-4"><p className="text-xs text-slate-500">Paragraphs</p><p className="font-mono text-lg font-bold tabular-nums">{wordStats.paras.toLocaleString()}</p></div>
            <div className="p-4"><p className="text-xs text-slate-500">Est. Reading Time</p><p className="font-mono text-lg font-bold tabular-nums">{wordStats.readMin} min</p></div>
          </div>
          <pre className="p-4 text-xs font-mono text-slate-600 dark:text-slate-300 max-h-60 overflow-y-auto whitespace-pre-wrap">{wordStats.preview}</pre>
        </div>
      )}

      {compareRes && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 text-xs font-mono flex gap-6">
            <span>Doc A: {compareRes.wordsA} words</span>
            <span>Doc B: {compareRes.wordsB} words</span>
          </div>
          <div className="p-4 max-h-96 overflow-y-auto font-mono text-xs space-y-0.5">
            {compareRes.diff.map((d, i) => (
              <pre
                key={i}
                className={`whitespace-pre-wrap px-2 py-0.5 rounded ${
                  d.added
                    ? 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-900 dark:text-emerald-200'
                    : d.removed
                    ? 'bg-rose-50 dark:bg-rose-950/50 text-rose-900 dark:text-rose-200 line-through'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                {d.value}
              </pre>
            ))}
          </div>
        </div>
      )}

      {processing && <ProgressPanel progress={progress} statusLabel="Processing Word document..." />}

      {error && (
        <div role="alert" className="rounded-xl border border-rose-200 dark:border-rose-900/60 bg-rose-50 dark:bg-rose-950/40 p-4 flex items-start gap-3 text-sm text-rose-800 dark:text-rose-200">
          <AlertCircle className="w-5 h-5 text-rose-600 shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      )}

      {report && <ResultDownloadPanel report={report} zipName="word_outputs.zip" onReset={() => setReport(null)} />}
    </div>
  );
};
