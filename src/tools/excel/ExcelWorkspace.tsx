import React, { useEffect, useState } from 'react';
import { AlertCircle, AlertTriangle, Play } from 'lucide-react';
import { ProgressPanel } from '../../components/ProgressPanel';
import { ResultDownloadPanel } from '../../components/ResultDownloadPanel';
import { UniversalUploader } from '../../components/UniversalUploader';
import { usePlatform } from '../../context/PlatformContext';
import {
  compareTwoWorkbooks,
  convertJsonToExcel,
  convertSpreadsheetFile,
  exportRowsToExcelBlob,
  mergeSpreadsheets,
  parseSpreadsheetFile,
  splitWorkbookSheets,
  transformSheetRows,
  type ParsedWorkbookInfo,
} from '../../services/excelService';
import type { ProcessingReport, ToolDefinition } from '../../types/platform';
import { reportTelemetry, stripExt } from '../../utils/fileUtils';

type ExcelAction =
  | 'convert'
  | 'json-to-excel'
  | 'clean-transform'
  | 'merge'
  | 'split'
  | 'compare';

export const ExcelWorkspace: React.FC<{ tool: ToolDefinition }> = ({ tool }) => {
  const { authToken } = usePlatform();
  const [files, setFiles] = useState<File[]>([]);
  const [action, setAction] = useState<ExcelAction>(() =>
    tool.id === 'excel-studio' ? 'clean-transform' : 'convert'
  );
  const [parsed, setParsed] = useState<ParsedWorkbookInfo | null>(null);
  const [activeSheet, setActiveSheet] = useState<string>('');
  const [targetFormat, setTargetFormat] = useState<'xlsx' | 'csv' | 'txt' | 'html' | 'json' | 'pdf'>('xlsx');
  const [mergeMode, setMergeMode] = useState<'sheets' | 'append'>('append');
  const [selectedSplitSheets, setSelectedSplitSheets] = useState<string[]>([]);

  // Transform options
  const [removeDupes, setRemoveDupes] = useState(true);
  const [removeEmptyRows, setRemoveEmptyRows] = useState(true);
  const [removeEmptyCols, setRemoveEmptyCols] = useState(false);
  const [sortCol, setSortCol] = useState(-1);
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');
  const [filterCol, setFilterCol] = useState(0);
  const [filterText, setFilterText] = useState('');

  const [compareRes, setCompareRes] = useState<Awaited<ReturnType<typeof compareTwoWorkbooks>> | null>(null);
  const [processing, setProcessing] = useState(false);
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [report, setReport] = useState<ProcessingReport | null>(null);

  useEffect(() => {
    let active = true;
    if (files.length === 0 || action === 'json-to-excel') {
      setParsed(null);
      setActiveSheet('');
      return;
    }
    parseSpreadsheetFile(files[0])
      .then((info) => {
        if (!active) return;
        setParsed(info);
        setActiveSheet(info.sheetNames[0]);
        setSelectedSplitSheets(info.sheetNames);
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : 'Unable to parse spreadsheet.');
      });
    return () => {
      active = false;
    };
  }, [files, action]);

  const handleRun = async () => {
    if (files.length === 0) {
      setError('Upload a spreadsheet or data file first.');
      return;
    }
    setProcessing(true);
    setProgress(30);
    setError(null);
    setReport(null);
    setCompareRes(null);
    const started = Date.now();

    try {
      if (action === 'convert') {
        const res = await convertSpreadsheetFile(files[0], targetFormat, activeSheet);
        setReport(res);
      } else if (action === 'json-to-excel') {
        const res = await convertJsonToExcel(files[0]);
        setReport(res);
      } else if (action === 'merge') {
        const res = await mergeSpreadsheets(files, mergeMode);
        setReport(res);
      } else if (action === 'split') {
        const res = await splitWorkbookSheets(files[0], selectedSplitSheets);
        setReport(res);
      } else if (action === 'compare') {
        if (files.length < 2) throw new Error('Upload 2 spreadsheets to compare.');
        const diff = await compareTwoWorkbooks(files[0], files[1]);
        setCompareRes(diff);
      } else if (action === 'clean-transform' && parsed && activeSheet) {
        const rows = parsed.sheetsPreview[activeSheet] || [];
        const transformed = transformSheetRows(rows, {
          removeDuplicates: removeDupes,
          removeEmptyRows,
          removeEmptyCols,
          sortColIndex: sortCol,
          sortDir,
          filterColIndex: filterCol,
          filterText,
          hasHeader: true,
        });
        const blob = exportRowsToExcelBlob(transformed.rows, activeSheet);
        const warnings: string[] = [];
        if (parsed.hasFormulas) {
          warnings.push('Transformed spreadsheet contains evaluated cell values; live Excel formulas are not recalculated during row filtering/deduplication.');
        }
        setReport({
          outputs: [
            {
              id: 'cleaned_xlsx',
              name: `${stripExt(files[0].name)}_cleaned.xlsx`,
              blob,
              mimeType: blob.type,
              size: blob.size,
            },
          ],
          warnings,
          stats: [
            { label: 'Rows Kept', value: String(transformed.rows.length) },
            { label: 'Rows Removed', value: String(transformed.removedRows) },
            { label: 'Empty Cols Removed', value: String(transformed.removedCols) },
          ],
        });
      }
      setProgress(100);
      void reportTelemetry(
        { toolId: tool.id, toolName: `Excel: ${action}`, fileName: files[0].name, success: true, durationMs: Date.now() - started },
        authToken
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Spreadsheet processing failed.');
    } finally {
      setProcessing(false);
    }
  };

  const previewRows = parsed && activeSheet ? parsed.sheetsPreview[activeSheet] || [] : [];
  const headers = previewRows[0] || [];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap gap-2">
        {(
          [
            ['convert', 'Convert (XLS/XLSX/CSV/JSON/HTML/TXT/PDF)'],
            ['json-to-excel', 'JSON to Excel'],
            ['clean-transform', 'Clean, Deduplicate, Sort & Filter'],
            ['merge', 'Merge Workbooks / CSVs'],
            ['split', 'Split / Extract Sheets'],
            ['compare', 'Compare 2 Spreadsheets'],
          ] as Array<[ExcelAction, string]>
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => {
              setAction(id);
              setReport(null);
              setCompareRes(null);
              setError(null);
            }}
            className={`rounded-lg px-3 py-2 text-xs font-semibold transition-colors cursor-pointer ${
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
        accept={action === 'json-to-excel' ? '.json,application/json' : '.xlsx,.xls,.csv'}
        acceptLabel={action === 'json-to-excel' ? 'JSON (.json)' : 'Excel & CSV (.xlsx, .xls, .csv)'}
        multiple={action === 'merge' || action === 'compare'}
        files={files}
        onFilesChange={(next) => {
          setFiles(next);
          setReport(null);
          setCompareRes(null);
        }}
      />

      {parsed?.hasFormulas && (
        <div className="rounded-lg border border-amber-200 dark:border-amber-900/60 bg-amber-50/70 dark:bg-amber-950/20 px-4 py-2.5 text-xs text-amber-900 dark:text-amber-200 flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
          <span>Formulas detected in workbook. Converting to XLSX preserves workbook structure; CSV/JSON/HTML/PDF exports output evaluated values.</span>
        </div>
      )}

      {/* Action-specific Options */}
      {files.length > 0 && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 p-5 space-y-4">
          {action === 'convert' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Output Format</label>
                <select
                  value={targetFormat}
                  onChange={(e) => setTargetFormat(e.target.value as typeof targetFormat)}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm"
                >
                  <option value="xlsx">Excel Workbook (.xlsx)</option>
                  <option value="csv">CSV Comma-Separated (.csv)</option>
                  <option value="json">JSON Array (.json)</option>
                  <option value="html">HTML Table (.html)</option>
                  <option value="txt">Tab-Separated TXT (.txt)</option>
                  <option value="pdf">PDF Table Report (.pdf)</option>
                </select>
              </div>
              {parsed && parsed.sheetNames.length > 1 && (
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Active Worksheet</label>
                  <select
                    value={activeSheet}
                    onChange={(e) => setActiveSheet(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm"
                  >
                    {parsed.sheetNames.map((n) => (
                      <option key={n} value={n}>{n}</option>
                    ))}
                  </select>
                </div>
              )}
            </div>
          )}

          {action === 'merge' && (
            <div className="flex gap-3">
              {(
                [
                  ['append', 'Append Rows into Single Sheet (Combine CSV/Excel)'],
                  ['sheets', 'Keep Each File as Separate Tabs'],
                ] as const
              ).map(([m, lbl]) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setMergeMode(m)}
                  className={`px-3.5 py-2 rounded-lg text-xs font-semibold cursor-pointer ${
                    mergeMode === m
                      ? 'bg-slate-900 dark:bg-blue-600 text-white'
                      : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700'
                  }`}
                >
                  {lbl}
                </button>
              ))}
            </div>
          )}

          {action === 'split' && parsed && (
            <div className="space-y-2">
              <p className="text-xs font-semibold text-slate-700 dark:text-slate-300">Select Sheets to Extract as Separate XLSX Files</p>
              <div className="flex flex-wrap gap-3">
                {parsed.sheetNames.map((name) => (
                  <label key={name} className="inline-flex items-center gap-2 text-sm cursor-pointer">
                    <input
                      type="checkbox"
                      checked={selectedSplitSheets.includes(name)}
                      onChange={(e) =>
                        setSelectedSplitSheets((prev) =>
                          e.target.checked ? [...prev, name] : prev.filter((x) => x !== name)
                        )
                      }
                      className="accent-blue-700"
                    />
                    {name}
                  </label>
                ))}
              </div>
            </div>
          )}

          {action === 'clean-transform' && (
            <div className="space-y-4">
              <div className="flex flex-wrap gap-5 text-sm">
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input type="checkbox" checked={removeDupes} onChange={(e) => setRemoveDupes(e.target.checked)} className="accent-blue-700" />
                  Remove Duplicate Rows
                </label>
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input type="checkbox" checked={removeEmptyRows} onChange={(e) => setRemoveEmptyRows(e.target.checked)} className="accent-blue-700" />
                  Remove Empty Rows
                </label>
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input type="checkbox" checked={removeEmptyCols} onChange={(e) => setRemoveEmptyCols(e.target.checked)} className="accent-blue-700" />
                  Remove Empty Columns
                </label>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                <div>
                  <label className="block text-xs text-slate-500 mb-1">Sort By Column</label>
                  <select value={sortCol} onChange={(e) => setSortCol(Number(e.target.value))} className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs">
                    <option value={-1}>No sorting</option>
                    {headers.map((h, i) => <option key={i} value={i}>{h || `Column ${i + 1}`}</option>)}
                  </select>
                </div>
                <div>
                  <label className="block text-xs text-slate-500 mb-1">Sort Order</label>
                  <select value={sortDir} onChange={(e) => setSortDir(e.target.value as 'asc' | 'desc')} className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs">
                    <option value="asc">Ascending (A→Z / 0→9)</option>
                    <option value="desc">Descending (Z→A / 9→0)</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs text-slate-500 mb-1">Filter Column</label>
                  <select value={filterCol} onChange={(e) => setFilterCol(Number(e.target.value))} className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs">
                    {headers.map((h, i) => <option key={i} value={i}>{h || `Column ${i + 1}`}</option>)}
                  </select>
                </div>
                <div>
                  <label className="block text-xs text-slate-500 mb-1">Keep Rows Matching Text</label>
                  <input type="text" value={filterText} onChange={(e) => setFilterText(e.target.value)} placeholder="Filter value..." className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs" />
                </div>
              </div>
            </div>
          )}

          <button
            type="button"
            onClick={handleRun}
            disabled={processing}
            className="inline-flex items-center gap-2 rounded-lg bg-blue-700 hover:bg-blue-800 px-5 py-2.5 text-sm font-semibold text-white cursor-pointer"
          >
            <Play className="w-4 h-4" /> Run Spreadsheet Operation
          </button>
        </div>
      )}

      {/* Interactive Live Spreadsheet Preview */}
      {parsed && previewRows.length > 0 && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 overflow-hidden">
          <div className="flex items-center justify-between gap-3 px-4 py-2.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900">
            <div className="flex items-center gap-2 overflow-x-auto">
              {parsed.sheetNames.map((name) => (
                <button
                  key={name}
                  type="button"
                  onClick={() => setActiveSheet(name)}
                  className={`px-3 py-1 rounded text-xs font-medium whitespace-nowrap cursor-pointer ${
                    activeSheet === name
                      ? 'bg-white dark:bg-slate-800 text-blue-700 dark:text-blue-400 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  {name}
                </button>
              ))}
            </div>
            <span className="font-mono text-xs text-slate-500 tabular-nums shrink-0">
              Showing {Math.min(25, previewRows.length)} of {previewRows.length} rows
            </span>
          </div>
          <div className="overflow-x-auto max-h-72">
            <table className="w-full text-xs text-left border-collapse">
              <thead className="bg-slate-50 dark:bg-slate-900 text-slate-600 dark:text-slate-300 sticky top-0">
                <tr>
                  <th className="px-3 py-2 border-b border-r border-slate-200 dark:border-slate-800 font-mono w-10">#</th>
                  {(previewRows[0] || []).slice(0, 14).map((cell, ci) => (
                    <th key={ci} className="px-3 py-2 border-b border-r border-slate-200 dark:border-slate-800 font-semibold whitespace-nowrap">
                      {cell || `Col ${ci + 1}`}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70 font-mono tabular-nums">
                {previewRows.slice(1, 26).map((row, ri) => (
                  <tr key={ri} className="hover:bg-slate-50 dark:hover:bg-slate-900/50">
                    <td className="px-3 py-1.5 border-r border-slate-100 dark:border-slate-800 text-slate-400">{ri + 2}</td>
                    {(previewRows[0] || []).slice(0, 14).map((_, ci) => (
                      <td key={ci} className="px-3 py-1.5 border-r border-slate-100 dark:border-slate-800 text-slate-700 dark:text-slate-300 max-w-[200px] truncate">
                        {row[ci] ?? ''}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Comparison Diff Table */}
      {compareRes && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 text-xs font-mono flex flex-wrap gap-6">
            <span>Sheet A ({compareRes.sheetA}): {compareRes.rowsA} rows</span>
            <span>Sheet B ({compareRes.sheetB}): {compareRes.rowsB} rows</span>
            <span className="font-semibold text-blue-700 dark:text-blue-400">{compareRes.totalDifferences} cell differences</span>
          </div>
          {compareRes.differences.length === 0 ? (
            <p className="p-5 text-sm text-emerald-700 dark:text-emerald-400">Both worksheets have identical cell values.</p>
          ) : (
            <div className="overflow-x-auto max-h-80">
              <table className="w-full text-xs text-left font-mono">
                <thead className="bg-slate-50 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800">
                  <tr>
                    <th className="px-4 py-2">Cell</th>
                    <th className="px-4 py-2">Workbook A</th>
                    <th className="px-4 py-2">Workbook B</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {compareRes.differences.map((d, i) => (
                    <tr key={i}>
                      <td className="px-4 py-2 font-semibold">{d.cellRef}</td>
                      <td className="px-4 py-2 text-rose-700 dark:text-rose-400">{d.valA || '(empty)'}</td>
                      <td className="px-4 py-2 text-emerald-700 dark:text-emerald-400">{d.valB || '(empty)'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {processing && <ProgressPanel progress={progress} statusLabel="Processing spreadsheet..." />}

      {error && (
        <div role="alert" className="rounded-xl border border-rose-200 dark:border-rose-900/60 bg-rose-50 dark:bg-rose-950/40 p-4 flex items-start gap-3 text-sm text-rose-800 dark:text-rose-200">
          <AlertCircle className="w-5 h-5 text-rose-600 shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      )}

      {report && <ResultDownloadPanel report={report} zipName="excel_outputs.zip" onReset={() => setReport(null)} />}
    </div>
  );
};
