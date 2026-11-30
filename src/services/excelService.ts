import * as XLSX from 'xlsx';
import type { OutputFileResult, ProcessingReport } from '../types/platform';
import { stripExt } from '../utils/fileUtils';
import { createPdfFromStructuredText } from './pdfService';

export interface ParsedWorkbookInfo {
  workbook: XLSX.WorkBook;
  sheetNames: string[];
  hasFormulas: boolean;
  sheetsPreview: Record<string, string[][]>;
}

export async function parseSpreadsheetFile(file: File): Promise<ParsedWorkbookInfo> {
  const ab = await file.arrayBuffer();
  const workbook = XLSX.read(ab, { type: 'array', cellFormula: true, cellNF: true });
  if (!workbook.SheetNames.length) {
    throw new Error('No worksheets found in this spreadsheet.');
  }
  let hasFormulas = false;
  const sheetsPreview: Record<string, string[][]> = {};

  for (const name of workbook.SheetNames) {
    const ws = workbook.Sheets[name];
    for (const cellKey of Object.keys(ws)) {
      if (!cellKey.startsWith('!') && ws[cellKey]?.f) {
        hasFormulas = true;
      }
    }
    const rows = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, defval: '' });
    sheetsPreview[name] = rows.map((r) => r.map((v) => String(v ?? '')));
  }

  return { workbook, sheetNames: workbook.SheetNames, hasFormulas, sheetsPreview };
}

export async function convertSpreadsheetFile(
  file: File,
  target: 'xlsx' | 'csv' | 'txt' | 'html' | 'json' | 'pdf',
  selectedSheet?: string
): Promise<ProcessingReport> {
  const parsed = await parseSpreadsheetFile(file);
  const sheetName = selectedSheet && parsed.sheetNames.includes(selectedSheet)
    ? selectedSheet
    : parsed.sheetNames[0];
  const ws = parsed.workbook.Sheets[sheetName];
  const base = stripExt(file.name);
  const warnings: string[] = [];

  if (parsed.hasFormulas && target !== 'xlsx') {
    warnings.push(
      `Formulas were detected in the source workbook. ${target.toUpperCase()} exports contain evaluated cell values rather than live Excel formulas.`
    );
  }

  if (target === 'xlsx') {
    const out = XLSX.write(parsed.workbook, { bookType: 'xlsx', type: 'array' });
    const blob = new Blob([out], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    });
    return {
      outputs: [{ id: `${base}_xlsx`, name: `${base}.xlsx`, blob, mimeType: blob.type, size: blob.size }],
      warnings,
      stats: [{ label: 'Sheets Preserved', value: String(parsed.sheetNames.length) }],
    };
  }

  if (target === 'csv') {
    const csv = XLSX.utils.sheet_to_csv(ws);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    return {
      outputs: [
        {
          id: `${base}_csv`,
          name: `${base}_${sheetName}.csv`,
          blob,
          mimeType: 'text/csv',
          size: blob.size,
          previewText: csv.slice(0, 6000),
        },
      ],
      warnings,
      stats: [{ label: 'Exported Sheet', value: sheetName }],
    };
  }

  if (target === 'txt') {
    const tsv = XLSX.utils.sheet_to_csv(ws, { FS: '\t' });
    const blob = new Blob([tsv], { type: 'text/plain;charset=utf-8' });
    return {
      outputs: [
        {
          id: `${base}_txt`,
          name: `${base}_${sheetName}.txt`,
          blob,
          mimeType: 'text/plain',
          size: blob.size,
          previewText: tsv.slice(0, 6000),
        },
      ],
      warnings,
    };
  }

  if (target === 'html') {
    const tableHtml = XLSX.utils.sheet_to_html(ws);
    const blob = new Blob([tableHtml], { type: 'text/html;charset=utf-8' });
    return {
      outputs: [
        {
          id: `${base}_html`,
          name: `${base}_${sheetName}.html`,
          blob,
          mimeType: 'text/html',
          size: blob.size,
          previewText: tableHtml.slice(0, 6000),
        },
      ],
      warnings,
    };
  }

  if (target === 'json') {
    const rows = XLSX.utils.sheet_to_json(ws, { defval: '' });
    const jsonStr = JSON.stringify(rows, null, 2);
    const blob = new Blob([jsonStr], { type: 'application/json;charset=utf-8' });
    return {
      outputs: [
        {
          id: `${base}_json`,
          name: `${base}_${sheetName}.json`,
          blob,
          mimeType: 'application/json',
          size: blob.size,
          previewText: jsonStr.slice(0, 6000),
        },
      ],
      warnings,
      stats: [{ label: 'JSON Records', value: String(rows.length) }],
    };
  }

  // PDF export
  const rows = parsed.sheetsPreview[sheetName] || [];
  const lines = rows.map((r) => r.join('  |  '));
  const out = await createPdfFromStructuredText(
    `${base} — ${sheetName}`,
    lines,
    {
      pageSize: 'A4',
      orientation: 'landscape',
      marginPt: 36,
      imageFit: 'contain',
      backgroundColor: '#ffffff',
      addPageNumbers: true,
      documentTitle: `${base} (${sheetName})`,
    },
    `${base}.pdf`
  );
  return {
    outputs: [out],
    warnings,
    stats: [
      { label: 'Sheet', value: sheetName },
      { label: 'Rows Exported', value: String(rows.length) },
    ],
  };
}

export async function convertJsonToExcel(file: File): Promise<ProcessingReport> {
  const raw = await file.text();
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error('Invalid JSON syntax. Please validate your JSON file first.');
  }
  const rows = Array.isArray(parsed) ? parsed : [parsed];
  const ws = XLSX.utils.json_to_sheet(rows as Record<string, unknown>[]);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Data');
  const out = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
  const blob = new Blob([out], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  return {
    outputs: [
      {
        id: 'json_xlsx',
        name: `${stripExt(file.name)}.xlsx`,
        blob,
        mimeType: blob.type,
        size: blob.size,
      },
    ],
    stats: [{ label: 'Rows Imported', value: String(rows.length) }],
  };
}

export async function mergeSpreadsheets(
  files: File[],
  mode: 'sheets' | 'append'
): Promise<ProcessingReport> {
  if (files.length < 2) throw new Error('Upload at least 2 Excel or CSV files to merge.');
  const outWb = XLSX.utils.book_new();

  if (mode === 'sheets') {
    let idx = 1;
    for (const f of files) {
      const parsed = await parseSpreadsheetFile(f);
      for (const sName of parsed.sheetNames) {
        const safeName = `${stripExt(f.name).slice(0, 16)}_${sName}`.slice(0, 28) + `_${idx++}`;
        XLSX.utils.book_append_sheet(outWb, parsed.workbook.Sheets[sName], safeName.slice(0, 31));
      }
    }
  } else {
    const mergedRows: string[][] = [];
    for (let i = 0; i < files.length; i++) {
      const parsed = await parseSpreadsheetFile(files[i]);
      const rows = parsed.sheetsPreview[parsed.sheetNames[0]] || [];
      if (i === 0) {
        mergedRows.push(...rows);
      } else {
        // Skip duplicate header row if matching first row
        const start =
          rows.length > 0 &&
          mergedRows.length > 0 &&
          rows[0].join('|') === mergedRows[0].join('|')
            ? 1
            : 0;
        mergedRows.push(...rows.slice(start));
      }
    }
    const ws = XLSX.utils.aoa_to_sheet(mergedRows);
    XLSX.utils.book_append_sheet(outWb, ws, 'Combined');
  }

  const arr = XLSX.write(outWb, { bookType: 'xlsx', type: 'array' });
  const blob = new Blob([arr], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  return {
    outputs: [{ id: 'merged_xlsx', name: 'merged_workbook.xlsx', blob, mimeType: blob.type, size: blob.size }],
    stats: [
      { label: 'Files Combined', value: String(files.length) },
      { label: 'Output Sheets', value: String(outWb.SheetNames.length) },
    ],
  };
}

export async function splitWorkbookSheets(file: File, onlySheets?: string[]): Promise<ProcessingReport> {
  const parsed = await parseSpreadsheetFile(file);
  const targets =
    onlySheets && onlySheets.length > 0
      ? parsed.sheetNames.filter((s) => onlySheets.includes(s))
      : parsed.sheetNames;
  if (targets.length === 0) throw new Error('Select at least one sheet to export.');

  const base = stripExt(file.name);
  const outputs: OutputFileResult[] = [];
  for (const name of targets) {
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, parsed.workbook.Sheets[name], name);
    const arr = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
    const blob = new Blob([arr], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    });
    outputs.push({
      id: `${base}_${name}`,
      name: `${base}_${name}.xlsx`,
      blob,
      mimeType: blob.type,
      size: blob.size,
    });
  }
  return {
    outputs,
    stats: [{ label: 'Exported Sheets', value: String(outputs.length) }],
  };
}

export function transformSheetRows(
  rows: string[][],
  options: {
    removeDuplicates?: boolean;
    removeEmptyRows?: boolean;
    removeEmptyCols?: boolean;
    sortColIndex?: number;
    sortDir?: 'asc' | 'desc';
    filterColIndex?: number;
    filterText?: string;
    hasHeader?: boolean;
  }
): { rows: string[][]; removedRows: number; removedCols: number } {
  if (rows.length === 0) return { rows: [], removedRows: 0, removedCols: 0 };
  const hasHeader = options.hasHeader ?? true;
  let header = hasHeader ? [rows[0]] : [];
  let body = hasHeader ? rows.slice(1) : [...rows];
  const initialBodyCount = body.length;

  if (options.removeEmptyRows) {
    body = body.filter((r) => r.some((cell) => String(cell ?? '').trim() !== ''));
  }

  if (options.removeDuplicates) {
    const seen = new Set<string>();
    body = body.filter((r) => {
      const key = r.map((c) => String(c ?? '').trim().toLowerCase()).join('\u0001');
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }

  if (options.filterText && options.filterText.trim() && options.filterColIndex !== undefined && options.filterColIndex >= 0) {
    const q = options.filterText.trim().toLowerCase();
    const ci = options.filterColIndex;
    body = body.filter((r) => String(r[ci] ?? '').toLowerCase().includes(q));
  }

  if (options.sortColIndex !== undefined && options.sortColIndex >= 0) {
    const ci = options.sortColIndex;
    const dir = options.sortDir === 'desc' ? -1 : 1;
    body.sort((a, b) => {
      const va = String(a[ci] ?? '');
      const vb = String(b[ci] ?? '');
      const na = Number(va);
      const nb = Number(vb);
      if (!Number.isNaN(na) && !Number.isNaN(nb) && va !== '' && vb !== '') {
        return (na - nb) * dir;
      }
      return va.localeCompare(vb) * dir;
    });
  }

  let combined = [...header, ...body];
  let removedCols = 0;

  if (options.removeEmptyCols && combined.length > 0) {
    const maxCols = Math.max(...combined.map((r) => r.length));
    const keepCols: number[] = [];
    for (let c = 0; c < maxCols; c++) {
      const hasVal = combined.some((r) => String(r[c] ?? '').trim() !== '');
      if (hasVal) keepCols.push(c);
      else removedCols += 1;
    }
    combined = combined.map((r) => keepCols.map((c) => r[c] ?? ''));
  }

  return {
    rows: combined,
    removedRows: Math.max(0, initialBodyCount - body.length),
    removedCols,
  };
}

export function exportRowsToExcelBlob(rows: string[][], sheetName = 'Cleaned'): Blob {
  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.aoa_to_sheet(rows);
  XLSX.utils.book_append_sheet(wb, ws, sheetName.slice(0, 31));
  const arr = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
  return new Blob([arr], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
}

export async function compareTwoWorkbooks(fileA: File, fileB: File) {
  const [a, b] = await Promise.all([parseSpreadsheetFile(fileA), parseSpreadsheetFile(fileB)]);
  const rowsA = a.sheetsPreview[a.sheetNames[0]] || [];
  const rowsB = b.sheetsPreview[b.sheetNames[0]] || [];
  const maxRows = Math.max(rowsA.length, rowsB.length);
  const diffs: Array<{ row: number; col: number; cellRef: string; valA: string; valB: string }> = [];

  for (let r = 0; r < maxRows; r++) {
    const ra = rowsA[r] || [];
    const rb = rowsB[r] || [];
    const maxCols = Math.max(ra.length, rb.length);
    for (let c = 0; c < maxCols; c++) {
      const va = String(ra[c] ?? '');
      const vb = String(rb[c] ?? '');
      if (va !== vb) {
        diffs.push({
          row: r + 1,
          col: c + 1,
          cellRef: XLSX.utils.encode_cell({ r, c }),
          valA: va,
          valB: vb,
        });
      }
    }
  }
  return {
    sheetA: a.sheetNames[0],
    sheetB: b.sheetNames[0],
    rowsA: rowsA.length,
    rowsB: rowsB.length,
    differences: diffs.slice(0, 500),
    totalDifferences: diffs.length,
  };
}
