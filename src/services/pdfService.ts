import { diffLines } from 'diff';
import { Document, HeadingLevel, Packer, Paragraph, TextRun } from 'docx';
import { degrees, PDFDocument, rgb, StandardFonts } from 'pdf-lib';
import * as pdfjsLib from 'pdfjs-dist';
import PptxGenJS from 'pptxgenjs';
import * as XLSX from 'xlsx';
import type { OutputFileResult, ProcessingReport } from '../types/platform';
import { parsePageRange, stripExt } from '../utils/fileUtils';
import { encodeCanvasToBmp } from './imageService';

pdfjsLib.GlobalWorkerOptions.workerSrc =
  typeof document !== 'undefined'
    ? new URL('./pdf.worker.min.mjs', document.baseURI).href
    : './pdf.worker.min.mjs';

export interface PdfDocumentSummary {
  pageCount: number;
  title: string;
  author: string;
  subject: string;
  creator: string;
  producer: string;
  keywords: string;
  encrypted: boolean;
  pageDimensions: Array<{ page: number; widthPt: number; heightPt: number }>;
}

export async function loadPdfJsDocument(data: ArrayBuffer | Uint8Array, password?: string) {
  const copy = data instanceof Uint8Array ? new Uint8Array(data) : new Uint8Array(data.slice(0));
  const loadingTask = pdfjsLib.getDocument({
    data: copy,
    password,
    useSystemFonts: true,
  });
  return loadingTask.promise;
}

export async function inspectPdfFile(file: File, password?: string): Promise<PdfDocumentSummary> {
  const ab = await file.arrayBuffer();
  let encrypted = false;
  let title = '';
  let author = '';
  let subject = '';
  let creator = '';
  let producer = '';
  let keywords = '';
  const pageDimensions: Array<{ page: number; widthPt: number; heightPt: number }> = [];

  try {
    const doc = await PDFDocument.load(ab, { ignoreEncryption: false });
    title = doc.getTitle() || '';
    author = doc.getAuthor() || '';
    subject = doc.getSubject() || '';
    creator = doc.getCreator() || '';
    producer = doc.getProducer() || '';
    keywords = doc.getKeywords() || '';
    const pages = doc.getPages();
    pages.forEach((p, idx) => {
      const { width, height } = p.getSize();
      pageDimensions.push({ page: idx + 1, widthPt: Math.round(width), heightPt: Math.round(height) });
    });
    return {
      pageCount: pages.length,
      title,
      author,
      subject,
      creator,
      producer,
      keywords,
      encrypted: false,
      pageDimensions,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message.toLowerCase() : '';
    if (msg.includes('encrypt') || msg.includes('password')) {
      encrypted = true;
    }
  }

  // Fallback inspection with PDF.js (handles encrypted PDFs when password is supplied)
  try {
    const pdfJsDoc = await loadPdfJsDocument(ab, password);
    const meta = await pdfJsDoc.getMetadata().catch(() => null);
    const info = (meta?.info || {}) as Record<string, string>;
    for (let i = 1; i <= pdfJsDoc.numPages; i++) {
      const p = await pdfJsDoc.getPage(i);
      const vp = p.getViewport({ scale: 1 });
      pageDimensions.push({ page: i, widthPt: Math.round(vp.width), heightPt: Math.round(vp.height) });
    }
    return {
      pageCount: pdfJsDoc.numPages,
      title: info.Title || title,
      author: info.Author || author,
      subject: info.Subject || subject,
      creator: info.Creator || creator,
      producer: info.Producer || producer,
      keywords: info.Keywords || keywords,
      encrypted,
      pageDimensions,
    };
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : '';
    if (encrypted || errMsg.toLowerCase().includes('password')) {
      throw new Error('This PDF is password-protected. Please unlock it first with the authorized password.');
    }
    throw new Error('Unable to read PDF file. The file may be corrupted or not a valid PDF.');
  }
}

export async function renderPdfPageToCanvas(
  pdfJsDoc: pdfjsLib.PDFDocumentProxy,
  pageNumber: number,
  scale = 1.5
): Promise<HTMLCanvasElement> {
  const page = await pdfJsDoc.getPage(pageNumber);
  const viewport = page.getViewport({ scale });
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(viewport.width));
  canvas.height = Math.max(1, Math.round(viewport.height));
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D context unavailable');
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvas, canvasContext: ctx, viewport }).promise;
  return canvas;
}

export async function generatePdfThumbnails(
  file: File,
  maxThumbnails = 60,
  onProgress?: (pct: number) => void
): Promise<Array<{ pageNumber: number; dataUrl: string; width: number; height: number }>> {
  const ab = await file.arrayBuffer();
  const pdfJsDoc = await loadPdfJsDocument(ab);
  const count = Math.min(pdfJsDoc.numPages, maxThumbnails);
  const thumbs: Array<{ pageNumber: number; dataUrl: string; width: number; height: number }> = [];
  for (let i = 1; i <= count; i++) {
    const canvas = await renderPdfPageToCanvas(pdfJsDoc, i, 0.35);
    thumbs.push({
      pageNumber: i,
      dataUrl: canvas.toDataURL('image/jpeg', 0.72),
      width: canvas.width,
      height: canvas.height,
    });
    onProgress?.(Math.round((i / count) * 100));
  }
  return thumbs;
}

export interface ExtractedPageContent {
  pageNumber: number;
  lines: string[];
  rows: string[][];
  fullText: string;
}

export async function extractPdfStructuredContent(
  file: File,
  pageNumbers?: number[],
  onProgress?: (pct: number) => void
): Promise<ExtractedPageContent[]> {
  const ab = await file.arrayBuffer();
  const pdfJsDoc = await loadPdfJsDocument(ab);
  const targets =
    pageNumbers && pageNumbers.length > 0
      ? pageNumbers
      : Array.from({ length: pdfJsDoc.numPages }, (_, i) => i + 1);

  const results: ExtractedPageContent[] = [];

  for (let idx = 0; idx < targets.length; idx++) {
    const pNum = targets[idx];
    const page = await pdfJsDoc.getPage(pNum);
    const content = await page.getTextContent();

    interface TextAtom {
      str: string;
      x: number;
      y: number;
    }

    const atoms: TextAtom[] = [];
    for (const item of content.items) {
      if ('str' in item && item.str.trim()) {
        const tx = item.transform;
        atoms.push({
          str: item.str,
          x: tx[4],
          y: Math.round(tx[5] / 4) * 4, // bucket y within ~4pt tolerance
        });
      }
    }

    // Group by Y descending (top to bottom), then sort each row by X ascending
    const rowMap = new Map<number, TextAtom[]>();
    for (const atom of atoms) {
      const existing = rowMap.get(atom.y);
      if (existing) existing.push(atom);
      else rowMap.set(atom.y, [atom]);
    }

    const sortedYs = Array.from(rowMap.keys()).sort((a, b) => b - a);
    const lines: string[] = [];
    const rows: string[][] = [];

    for (const y of sortedYs) {
      const rowItems = rowMap.get(y)!.sort((a, b) => a.x - b.x);
      // Reconstruct cells by detecting larger horizontal gaps (> 16pt)
      const cells: string[] = [];
      let currentCell = '';
      let prevX: number | null = null;
      for (const item of rowItems) {
        if (prevX !== null && item.x - prevX > 28) {
          cells.push(currentCell.trim());
          currentCell = item.str;
        } else {
          currentCell = currentCell ? `${currentCell} ${item.str}` : item.str;
        }
        prevX = item.x + item.str.length * 4.5;
      }
      if (currentCell.trim()) cells.push(currentCell.trim());
      if (cells.length > 0) {
        rows.push(cells);
        lines.push(cells.join('  '));
      }
    }

    results.push({
      pageNumber: pNum,
      lines,
      rows,
      fullText: lines.join('\n'),
    });

    onProgress?.(Math.round(((idx + 1) / targets.length) * 100));
  }

  return results;
}

export async function convertPdfToImages(
  file: File,
  options: {
    format: 'jpg' | 'png' | 'webp' | 'bmp' | 'tiff' | 'gif';
    pageRange: string;
    dpi: number;
    quality: number;
  },
  onProgress?: (pct: number) => void
): Promise<ProcessingReport> {
  const ab = await file.arrayBuffer();
  const pdfJsDoc = await loadPdfJsDocument(ab);
  const pages = parsePageRange(options.pageRange, pdfJsDoc.numPages);
  const scale = Math.max(0.75, Math.min(4.2, options.dpi / 72));
  const baseName = stripExt(file.name);
  const outputs: OutputFileResult[] = [];
  const warnings: string[] = [];

  for (let i = 0; i < pages.length; i++) {
    const pNum = pages[i];
    const canvas = await renderPdfPageToCanvas(pdfJsDoc, pNum, scale);
    let blob: Blob;
    let mimeType: string;
    let ext: string = options.format;

    if (options.format === 'bmp') {
      blob = encodeCanvasToBmp(canvas);
      mimeType = 'image/bmp';
    } else if (options.format === 'tiff' || options.format === 'gif') {
      const pngBlob = await new Promise<Blob>((resolve, reject) =>
        canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Canvas export failed'))), 'image/png')
      );
      const fd = new FormData();
      fd.append('file', pngBlob, `page_${pNum}.png`);
      fd.append('format', options.format);
      fd.append('quality', String(Math.round(options.quality * 100)));
      const resp = await fetch('/api/image/process', { method: 'POST', body: fd });
      if (!resp.ok) {
        const err = await resp.json().catch(() => ({ error: 'Server image conversion failed' }));
        throw new Error(err.error || 'Server image conversion failed');
      }
      blob = await resp.blob();
      mimeType = options.format === 'tiff' ? 'image/tiff' : 'image/gif';
    } else {
      mimeType =
        options.format === 'jpg'
          ? 'image/jpeg'
          : options.format === 'webp'
          ? 'image/webp'
          : 'image/png';
      blob = await new Promise<Blob>((resolve, reject) =>
        canvas.toBlob(
          (b) => (b ? resolve(b) : reject(new Error('Failed to encode image'))),
          mimeType,
          options.quality
        )
      );
    }

    const previewUrl =
      options.format === 'tiff'
        ? canvas.toDataURL('image/jpeg', 0.75)
        : URL.createObjectURL(blob);

    outputs.push({
      id: `${baseName}_p${pNum}`,
      name: `${baseName}_page_${pNum}.${ext}`,
      blob,
      mimeType,
      size: blob.size,
      previewUrl,
      meta: { Page: pNum, Dimensions: `${canvas.width} × ${canvas.height}px`, DPI: options.dpi },
    });

    onProgress?.(Math.round(((i + 1) / pages.length) * 100));
  }

  return {
    outputs,
    warnings,
    stats: [
      { label: 'Pages Exported', value: String(outputs.length) },
      { label: 'Format', value: options.format.toUpperCase() },
      { label: 'Resolution', value: `${options.dpi} DPI` },
    ],
  };
}

export async function convertPdfToDocument(
  file: File,
  target: 'docx' | 'xlsx' | 'pptx' | 'txt' | 'html' | 'rtf' | 'csv' | 'md',
  pageRange: string,
  onProgress?: (pct: number) => void
): Promise<ProcessingReport> {
  const ab = await file.arrayBuffer();
  const pdfJsDoc = await loadPdfJsDocument(ab);
  const pages = parsePageRange(pageRange, pdfJsDoc.numPages);
  const baseName = stripExt(file.name);
  const warnings: string[] = [];

  if (target === 'pptx') {
    const pptx = new PptxGenJS();
    pptx.layout = 'LAYOUT_WIDE';
    for (let i = 0; i < pages.length; i++) {
      const pNum = pages[i];
      const canvas = await renderPdfPageToCanvas(pdfJsDoc, pNum, 1.6);
      const dataUrl = canvas.toDataURL('image/jpeg', 0.88);
      const slide = pptx.addSlide();
      slide.addImage({ data: dataUrl, x: 0, y: 0, w: '100%', h: '100%', sizing: { type: 'contain', w: 13.33, h: 7.5 } });
      const content = await extractPdfStructuredContent(file, [pNum]);
      if (content[0]?.fullText) {
        slide.addNotes(content[0].fullText.slice(0, 4000));
      }
      onProgress?.(Math.round(((i + 1) / pages.length) * 90));
    }
    const blob = (await pptx.write({ outputType: 'blob' })) as Blob;
    onProgress?.(100);
    warnings.push(
      'Each PDF page is preserved visually as a high-resolution slide image with extracted text attached to slide speaker notes.'
    );
    return {
      outputs: [
        {
          id: `${baseName}_pptx`,
          name: `${baseName}.pptx`,
          blob,
          mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
          size: blob.size,
        },
      ],
      warnings,
      stats: [{ label: 'Slides Created', value: String(pages.length) }],
    };
  }

  const extracted = await extractPdfStructuredContent(file, pages, (p) => onProgress?.(Math.round(p * 0.85)));
  const totalChars = extracted.reduce((sum, p) => sum + p.fullText.length, 0);
  if (totalChars < 10) {
    warnings.push(
      'Little or no selectable text was found in this PDF. If it is a scanned document, use the OCR & Document Scanner tool instead.'
    );
  }

  if (target === 'docx') {
    const children: Paragraph[] = [];
    for (const page of extracted) {
      children.push(
        new Paragraph({
          text: `Page ${page.pageNumber}`,
          heading: HeadingLevel.HEADING_2,
          spacing: { before: 240, after: 120 },
        })
      );
      if (page.lines.length === 0) {
        children.push(new Paragraph({ children: [new TextRun({ text: '[No extractable text on this page]', italics: true })] }));
      } else {
        for (const line of page.lines) {
          children.push(new Paragraph({ children: [new TextRun(line)], spacing: { after: 80 } }));
        }
      }
    }
    const doc = new Document({ sections: [{ children }] });
    const blob = await Packer.toBlob(doc);
    warnings.push(
      'PDF text and paragraph order were extracted into editable DOCX. Complex multi-column vector layouts, custom fonts, or decorative graphics may require minor formatting review.'
    );
    onProgress?.(100);
    return {
      outputs: [
        {
          id: `${baseName}_docx`,
          name: `${baseName}.docx`,
          blob,
          mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
          size: blob.size,
          previewText: extracted.map((p) => `--- Page ${p.pageNumber} ---\n${p.fullText}`).join('\n\n').slice(0, 6000),
        },
      ],
      warnings,
      stats: [
        { label: 'Pages Extracted', value: String(extracted.length) },
        { label: 'Characters', value: String(totalChars) },
      ],
    };
  }

  if (target === 'xlsx' || target === 'csv') {
    const wb = XLSX.utils.book_new();
    const allRows: string[][] = [];
    let multiColumnRows = 0;

    for (const page of extracted) {
      const sheetRows = page.rows.length > 0 ? page.rows : [['[No extractable text]']];
      sheetRows.forEach((r) => {
        if (r.length > 1) multiColumnRows += 1;
        allRows.push(r);
      });
      const ws = XLSX.utils.aoa_to_sheet(sheetRows);
      XLSX.utils.book_append_sheet(wb, ws, `Page_${page.pageNumber}`);
    }

    if (multiColumnRows === 0) {
      warnings.push(
        'No multi-column grid spacing was detected automatically; lines were placed in single columns for manual review.'
      );
    }

    if (target === 'xlsx') {
      const out = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
      const blob = new Blob([out], {
        type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      });
      onProgress?.(100);
      return {
        outputs: [
          {
            id: `${baseName}_xlsx`,
            name: `${baseName}.xlsx`,
            blob,
            mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
            size: blob.size,
            previewText: allRows.slice(0, 40).map((r) => r.join(' | ')).join('\n'),
          },
        ],
        warnings,
        stats: [
          { label: 'Sheets', value: String(extracted.length) },
          { label: 'Extracted Rows', value: String(allRows.length) },
        ],
      };
    } else {
      const csvText = allRows
        .map((row) =>
          row.map((cell) => `"${String(cell).replace(/"/g, '""')}"`).join(',')
        )
        .join('\n');
      const blob = new Blob([csvText], { type: 'text/csv;charset=utf-8' });
      onProgress?.(100);
      return {
        outputs: [
          {
            id: `${baseName}_csv`,
            name: `${baseName}.csv`,
            blob,
            mimeType: 'text/csv',
            size: blob.size,
            previewText: csvText.slice(0, 6000),
          },
        ],
        warnings,
        stats: [{ label: 'CSV Rows', value: String(allRows.length) }],
      };
    }
  }

  let outputText = '';
  let mimeType = 'text/plain;charset=utf-8';
  let ext = 'txt';

  if (target === 'txt') {
    outputText = extracted.map((p) => `=== Page ${p.pageNumber} ===\n${p.fullText}`).join('\n\n');
  } else if (target === 'md') {
    ext = 'md';
    mimeType = 'text/markdown;charset=utf-8';
    outputText = extracted
      .map((p) => `## Page ${p.pageNumber}\n\n${p.lines.map((l) => `${l}\n`).join('\n')}`)
      .join('\n---\n\n');
  } else if (target === 'html') {
    ext = 'html';
    mimeType = 'text/html;charset=utf-8';
    const esc = (s: string) =>
      s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const sections = extracted
      .map(
        (p) =>
          `<section data-page="${p.pageNumber}"><h2>Page ${p.pageNumber}</h2>${p.lines
            .map((l) => `<p>${esc(l)}</p>`)
            .join('')}</section>`
      )
      .join('\n');
    outputText = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${esc(
      baseName
    )}</title><style>body{font-family:system-ui,sans-serif;max-width:820px;margin:2rem auto;line-height:1.6;color:#0f172a;padding:0 1rem}section{margin-bottom:2rem;padding-bottom:1.5rem;border-bottom:1px solid #e2e8f0}</style></head><body><h1>${esc(
      baseName
    )}</h1>${sections}</body></html>`;
  } else if (target === 'rtf') {
    ext = 'rtf';
    mimeType = 'application/rtf';
    const escRtf = (s: string) =>
      s
        .replace(/\\/g, '\\\\')
        .replace(/\{/g, '\\{')
        .replace(/\}/g, '\\}')
        .replace(/[^\x00-\x7F]/g, (ch) => `\\u${ch.charCodeAt(0)}?`);
    const body = extracted
      .map(
        (p) =>
          `\\b Page ${p.pageNumber}\\b0\\par\n` +
          p.lines.map((l) => `${escRtf(l)}\\par`).join('\n')
      )
      .join('\n\\page\n');
    outputText = `{\\rtf1\\ansi\\deff0{\\fonttbl{\\f0 Helvetica;}}\\fs22\n${body}\n}`;
  }

  const blob = new Blob([outputText], { type: mimeType });
  onProgress?.(100);
  return {
    outputs: [
      {
        id: `${baseName}_${ext}`,
        name: `${baseName}.${ext}`,
        blob,
        mimeType,
        size: blob.size,
        previewText: outputText.slice(0, 6000),
      },
    ],
    warnings,
    stats: [
      { label: 'Pages', value: String(extracted.length) },
      { label: 'Characters', value: String(outputText.length) },
    ],
  };
}

export interface PdfCreationOptions {
  pageSize: 'A4' | 'A3' | 'A5' | 'Letter' | 'Legal' | 'Custom';
  customWidthMm?: number;
  customHeightMm?: number;
  orientation: 'portrait' | 'landscape';
  marginPt: number;
  imageFit: 'contain' | 'cover' | 'original';
  backgroundColor: string;
  addPageNumbers: boolean;
  documentTitle: string;
  blankPageCount?: number;
}

export function resolvePageSizePt(options: PdfCreationOptions): [number, number] {
  const sizes: Record<string, [number, number]> = {
    A4: [595.28, 841.89],
    A3: [841.89, 1190.55],
    A5: [419.53, 595.28],
    Letter: [612, 792],
    Legal: [612, 1008],
  };
  let dims: [number, number] =
    options.pageSize === 'Custom'
      ? [
          Math.max(100, ((options.customWidthMm || 210) / 25.4) * 72),
          Math.max(100, ((options.customHeightMm || 297) / 25.4) * 72),
        ]
      : sizes[options.pageSize] || sizes.A4;
  if (options.orientation === 'landscape' && dims[0] < dims[1]) {
    dims = [dims[1], dims[0]];
  }
  return dims;
}

function hexToRgbColor(hex: string) {
  const clean = hex.replace('#', '');
  const r = parseInt(clean.slice(0, 2), 16) || 255;
  const g = parseInt(clean.slice(2, 4), 16) || 255;
  const b = parseInt(clean.slice(4, 6), 16) || 255;
  return rgb(r / 255, g / 255, b / 255);
}

async function normalizeImageToEmbeddable(file: File): Promise<{ bytes: Uint8Array; isPng: boolean }> {
  const name = file.name.toLowerCase();
  if (name.endsWith('.tif') || name.endsWith('.tiff') || name.endsWith('.heic') || name.endsWith('.avif')) {
    const fd = new FormData();
    fd.append('file', file);
    fd.append('format', 'png');
    const resp = await fetch('/api/image/process', { method: 'POST', body: fd });
    if (!resp.ok) throw new Error(`Unable to decode ${file.name} on server.`);
    const buf = await resp.arrayBuffer();
    return { bytes: new Uint8Array(buf), isPng: true };
  }

  if (file.type === 'image/jpeg' || name.endsWith('.jpg') || name.endsWith('.jpeg')) {
    return { bytes: new Uint8Array(await file.arrayBuffer()), isPng: false };
  }
  if (file.type === 'image/png' || name.endsWith('.png')) {
    return { bytes: new Uint8Array(await file.arrayBuffer()), isPng: true };
  }

  // Convert WebP / BMP / GIF / SVG via browser canvas to PNG
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error(`Unable to decode image ${file.name}`));
      el.src = url;
    });
    const canvas = document.createElement('canvas');
    canvas.width = img.naturalWidth || 800;
    canvas.height = img.naturalHeight || 600;
    const ctx = canvas.getContext('2d')!;
    ctx.drawImage(img, 0, 0);
    const pngBlob = await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Image conversion failed'))), 'image/png')
    );
    return { bytes: new Uint8Array(await pngBlob.arrayBuffer()), isPng: true };
  } finally {
    URL.revokeObjectURL(url);
  }
}

export async function createPdfFromImages(
  files: File[],
  options: PdfCreationOptions,
  onProgress?: (pct: number) => void
): Promise<ProcessingReport> {
  if (files.length === 0) throw new Error('Please upload at least one image.');
  const pdfDoc = await PDFDocument.create();
  if (options.documentTitle) pdfDoc.setTitle(options.documentTitle);
  const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const [pageW, pageH] = resolvePageSizePt(options);
  const bg = hexToRgbColor(options.backgroundColor || '#ffffff');

  for (let i = 0; i < files.length; i++) {
    const { bytes, isPng } = await normalizeImageToEmbeddable(files[i]);
    const embedded = isPng ? await pdfDoc.embedPng(bytes) : await pdfDoc.embedJpg(bytes);
    const page = pdfDoc.addPage([pageW, pageH]);
    page.drawRectangle({ x: 0, y: 0, width: pageW, height: pageH, color: bg });

    const margin = Math.max(0, Math.min(120, options.marginPt));
    const availW = Math.max(40, pageW - margin * 2);
    const availH = Math.max(40, pageH - margin * 2 - (options.addPageNumbers ? 18 : 0));

    let drawW = embedded.width;
    let drawH = embedded.height;

    if (options.imageFit === 'contain') {
      const ratio = Math.min(availW / embedded.width, availH / embedded.height);
      drawW = embedded.width * ratio;
      drawH = embedded.height * ratio;
    } else if (options.imageFit === 'cover') {
      const ratio = Math.max(availW / embedded.width, availH / embedded.height);
      drawW = embedded.width * ratio;
      drawH = embedded.height * ratio;
    } else {
      const scale = Math.min(1, availW / embedded.width, availH / embedded.height);
      drawW = embedded.width * scale;
      drawH = embedded.height * scale;
    }

    const x = (pageW - drawW) / 2;
    const y = (pageH - drawH) / 2 + (options.addPageNumbers ? 6 : 0);
    page.drawImage(embedded, { x, y, width: drawW, height: drawH });

    if (options.addPageNumbers) {
      const label = `${i + 1} / ${files.length}`;
      const tw = font.widthOfTextAtSize(label, 9);
      page.drawText(label, { x: (pageW - tw) / 2, y: 14, size: 9, font, color: rgb(0.35, 0.35, 0.4) });
    }
    onProgress?.(Math.round(((i + 1) / files.length) * 95));
  }

  const outBytes = await pdfDoc.save();
  const blob = new Blob([outBytes as BlobPart], { type: 'application/pdf' });
  onProgress?.(100);
  const name = `${stripExt(options.documentTitle || files[0].name || 'images')}.pdf`;
  return {
    outputs: [{ id: 'images_pdf', name, blob, mimeType: 'application/pdf', size: blob.size }],
    stats: [
      { label: 'Pages', value: String(files.length) },
      { label: 'Page Size', value: `${options.pageSize} (${options.orientation})` },
    ],
  };
}

export async function createBlankPdf(options: PdfCreationOptions): Promise<ProcessingReport> {
  const count = Math.max(1, Math.min(200, options.blankPageCount || 1));
  const pdfDoc = await PDFDocument.create();
  if (options.documentTitle) pdfDoc.setTitle(options.documentTitle);
  const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const [pageW, pageH] = resolvePageSizePt(options);
  const bg = hexToRgbColor(options.backgroundColor || '#ffffff');

  for (let i = 0; i < count; i++) {
    const page = pdfDoc.addPage([pageW, pageH]);
    page.drawRectangle({ x: 0, y: 0, width: pageW, height: pageH, color: bg });
    if (options.addPageNumbers) {
      const label = `${i + 1}`;
      const tw = font.widthOfTextAtSize(label, 10);
      page.drawText(label, { x: (pageW - tw) / 2, y: 18, size: 10, font, color: rgb(0.4, 0.4, 0.45) });
    }
  }
  const bytes = await pdfDoc.save();
  const blob = new Blob([bytes as BlobPart], { type: 'application/pdf' });
  return {
    outputs: [
      {
        id: 'blank_pdf',
        name: `${stripExt(options.documentTitle || 'blank_document')}.pdf`,
        blob,
        mimeType: 'application/pdf',
        size: blob.size,
      },
    ],
    stats: [{ label: 'Blank Pages', value: String(count) }],
  };
}

/**
 * Generates a clean multi-page PDF from plain text, stripped HTML, Markdown, or tabular CSV lines.
 */
export async function createPdfFromStructuredText(
  title: string,
  paragraphs: string[],
  options: PdfCreationOptions,
  fileName = 'document.pdf'
): Promise<OutputFileResult> {
  const pdfDoc = await PDFDocument.create();
  pdfDoc.setTitle(options.documentTitle || title);
  const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const boldFont = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const [pageW, pageH] = resolvePageSizePt(options);
  const bg = hexToRgbColor(options.backgroundColor || '#ffffff');
  const margin = Math.max(24, options.marginPt || 44);
  const maxLineWidth = pageW - margin * 2;
  const fontSize = 10.5;
  const lineHeight = 15.5;

  // Strip non-WinAnsi characters safely so StandardFonts never crash
  const safeText = (s: string) =>
    s
      .replace(/[\u2018\u2019]/g, "'")
      .replace(/[\u201C\u201D]/g, '"')
      .replace(/[\u2013\u2014]/g, '-')
      .replace(/\u2022/g, '*')
      .replace(/\t/g, '    ')
      .replace(/[^\x20-\x7E\xA0-\xFF]/g, '?');

  let page = pdfDoc.addPage([pageW, pageH]);
  page.drawRectangle({ x: 0, y: 0, width: pageW, height: pageH, color: bg });
  let y = pageH - margin;

  const drawTitle = safeText(options.documentTitle || title);
  if (drawTitle) {
    page.drawText(drawTitle.slice(0, 90), {
      x: margin,
      y: y - 4,
      size: 16,
      font: boldFont,
      color: rgb(0.06, 0.09, 0.16),
    });
    y -= 28;
  }

  for (const rawPara of paragraphs) {
    const cleaned = safeText(rawPara);
    const isHeading = cleaned.startsWith('# ');
    const usedFont = isHeading ? boldFont : font;
    const usedSize = isHeading ? 13 : fontSize;
    const textToWrap = isHeading ? cleaned.slice(2) : cleaned;

    const words = textToWrap.split(/\s+/).filter(Boolean);
    if (words.length === 0) {
      y -= lineHeight * 0.65;
      continue;
    }

    let currentLine = '';
    for (const word of words) {
      const candidate = currentLine ? `${currentLine} ${word}` : word;
      if (usedFont.widthOfTextAtSize(candidate, usedSize) <= maxLineWidth) {
        currentLine = candidate;
      } else {
        if (y < margin + 24) {
          page = pdfDoc.addPage([pageW, pageH]);
          page.drawRectangle({ x: 0, y: 0, width: pageW, height: pageH, color: bg });
          y = pageH - margin;
        }
        page.drawText(currentLine, {
          x: margin,
          y,
          size: usedSize,
          font: usedFont,
          color: rgb(0.12, 0.16, 0.23),
        });
        y -= isHeading ? lineHeight + 3 : lineHeight;
        currentLine = word;
      }
    }

    if (currentLine) {
      if (y < margin + 24) {
        page = pdfDoc.addPage([pageW, pageH]);
        page.drawRectangle({ x: 0, y: 0, width: pageW, height: pageH, color: bg });
        y = pageH - margin;
      }
      page.drawText(currentLine, {
        x: margin,
        y,
        size: usedSize,
        font: usedFont,
        color: rgb(0.12, 0.16, 0.23),
      });
      y -= isHeading ? lineHeight + 6 : lineHeight + 4;
    }
  }

  if (options.addPageNumbers) {
    const pages = pdfDoc.getPages();
    pages.forEach((p, idx) => {
      const label = `Page ${idx + 1} of ${pages.length}`;
      const tw = font.widthOfTextAtSize(label, 9);
      p.drawText(label, { x: (pageW - tw) / 2, y: 16, size: 9, font, color: rgb(0.45, 0.48, 0.54) });
    });
  }

  const bytes = await pdfDoc.save();
  const blob = new Blob([bytes as BlobPart], { type: 'application/pdf' });
  return {
    id: `${stripExt(fileName)}_pdf`,
    name: fileName.endsWith('.pdf') ? fileName : `${stripExt(fileName)}.pdf`,
    blob,
    mimeType: 'application/pdf',
    size: blob.size,
  };
}

export async function mergePdfs(
  files: File[],
  options: { includePortfolioCover?: boolean; portfolioTitle?: string } = {},
  onProgress?: (pct: number) => void
): Promise<ProcessingReport> {
  if (files.length < 2) throw new Error('Please upload at least 2 PDF files to merge.');
  const merged = await PDFDocument.create();
  const font = await merged.embedFont(StandardFonts.Helvetica);
  const bold = await merged.embedFont(StandardFonts.HelveticaBold);

  const tocEntries: Array<{ name: string; startPage: number; pages: number }> = [];
  let runningPage = options.includePortfolioCover ? 2 : 1;

  const loadedDocs: PDFDocument[] = [];
  for (let i = 0; i < files.length; i++) {
    const ab = await files[i].arrayBuffer();
    const doc = await PDFDocument.load(ab);
    loadedDocs.push(doc);
    tocEntries.push({ name: files[i].name, startPage: runningPage, pages: doc.getPageCount() });
    runningPage += doc.getPageCount();
  }

  if (options.includePortfolioCover) {
    const cover = merged.addPage([595.28, 841.89]);
    cover.drawText((options.portfolioTitle || 'PDF Portfolio').slice(0, 70), {
      x: 50,
      y: 770,
      size: 22,
      font: bold,
      color: rgb(0.06, 0.09, 0.16),
    });
    cover.drawText(`Compiled ${files.length} PDF documents (${runningPage - 2} total pages)`, {
      x: 50,
      y: 744,
      size: 11,
      font,
      color: rgb(0.35, 0.4, 0.5),
    });
    let y = 700;
    tocEntries.forEach((entry, idx) => {
      if (y > 60) {
        cover.drawText(`${idx + 1}. ${entry.name.slice(0, 62)}`, {
          x: 50,
          y,
          size: 11,
          font: bold,
          color: rgb(0.1, 0.14, 0.22),
        });
        cover.drawText(`Pages ${entry.startPage}–${entry.startPage + entry.pages - 1} (${entry.pages} pg)`, {
          x: 420,
          y,
          size: 10,
          font,
          color: rgb(0.35, 0.4, 0.5),
        });
        y -= 24;
      }
    });
  }

  for (let i = 0; i < loadedDocs.length; i++) {
    const src = loadedDocs[i];
    const copied = await merged.copyPages(src, src.getPageIndices());
    copied.forEach((p) => merged.addPage(p));
    onProgress?.(Math.round(((i + 1) / loadedDocs.length) * 95));
  }

  const bytes = await merged.save();
  const blob = new Blob([bytes as BlobPart], { type: 'application/pdf' });
  onProgress?.(100);
  return {
    outputs: [
      {
        id: 'merged_pdf',
        name: options.includePortfolioCover ? 'documaster_portfolio.pdf' : 'merged_document.pdf',
        blob,
        mimeType: 'application/pdf',
        size: blob.size,
      },
    ],
    stats: [
      { label: 'Files Combined', value: String(files.length) },
      { label: 'Total Pages', value: String(merged.getPageCount()) },
    ],
  };
}

export async function splitPdf(
  file: File,
  mode: 'range' | 'every' | 'size',
  options: { pageRange?: string; maxChunkKb?: number },
  onProgress?: (pct: number) => void
): Promise<ProcessingReport> {
  const ab = await file.arrayBuffer();
  const src = await PDFDocument.load(ab);
  const total = src.getPageCount();
  const baseName = stripExt(file.name);
  const outputs: OutputFileResult[] = [];

  if (mode === 'range') {
    const pages = parsePageRange(options.pageRange || '1', total);
    const outDoc = await PDFDocument.create();
    const copied = await outDoc.copyPages(
      src,
      pages.map((p) => p - 1)
    );
    copied.forEach((p) => outDoc.addPage(p));
    const bytes = await outDoc.save();
    const blob = new Blob([bytes as BlobPart], { type: 'application/pdf' });
    outputs.push({
      id: `${baseName}_split`,
      name: `${baseName}_pages_${pages[0]}-${pages[pages.length - 1]}.pdf`,
      blob,
      mimeType: 'application/pdf',
      size: blob.size,
    });
    onProgress?.(100);
  } else if (mode === 'every') {
    for (let i = 0; i < total; i++) {
      const single = await PDFDocument.create();
      const [p] = await single.copyPages(src, [i]);
      single.addPage(p);
      const bytes = await single.save();
      const blob = new Blob([bytes as BlobPart], { type: 'application/pdf' });
      outputs.push({
        id: `${baseName}_p${i + 1}`,
        name: `${baseName}_page_${i + 1}.pdf`,
        blob,
        mimeType: 'application/pdf',
        size: blob.size,
      });
      onProgress?.(Math.round(((i + 1) / total) * 100));
    }
  } else {
    // Split by approximate target file size (KB)
    const maxBytes = Math.max(50, options.maxChunkKb || 500) * 1024;
    let currentIndices: number[] = [];
    let part = 1;
    for (let i = 0; i < total; i++) {
      currentIndices.push(i);
      const testDoc = await PDFDocument.create();
      const copied = await testDoc.copyPages(src, currentIndices);
      copied.forEach((p) => testDoc.addPage(p));
      const testBytes = await testDoc.save();

      if (testBytes.length > maxBytes && currentIndices.length > 1) {
        currentIndices.pop();
        const flushDoc = await PDFDocument.create();
        const flushPages = await flushDoc.copyPages(src, currentIndices);
        flushPages.forEach((p) => flushDoc.addPage(p));
        const flushBytes = await flushDoc.save();
        const blob = new Blob([flushBytes as BlobPart], { type: 'application/pdf' });
        outputs.push({
          id: `${baseName}_part_${part}`,
          name: `${baseName}_part_${part}.pdf`,
          blob,
          mimeType: 'application/pdf',
          size: blob.size,
        });
        part += 1;
        currentIndices = [i];
      }
      onProgress?.(Math.round(((i + 1) / total) * 95));
    }
    if (currentIndices.length > 0) {
      const flushDoc = await PDFDocument.create();
      const flushPages = await flushDoc.copyPages(src, currentIndices);
      flushPages.forEach((p) => flushDoc.addPage(p));
      const flushBytes = await flushDoc.save();
      const blob = new Blob([flushBytes as BlobPart], { type: 'application/pdf' });
      outputs.push({
        id: `${baseName}_part_${part}`,
        name: `${baseName}_part_${part}.pdf`,
        blob,
        mimeType: 'application/pdf',
        size: blob.size,
      });
    }
    onProgress?.(100);
  }

  return {
    outputs,
    stats: [
      { label: 'Source Pages', value: String(total) },
      { label: 'Output PDFs', value: String(outputs.length) },
    ],
  };
}

export interface PageEditSpec {
  id: string;
  source: 'primary' | 'blank' | 'extra';
  sourceIndex: number; // 0-based page index
  extraFileKey?: string;
  rotation: number; // 0, 90, 180, 270
}

export async function buildOrganizedPdf(
  primaryFile: File,
  specs: PageEditSpec[],
  extraFiles: Record<string, File>,
  onProgress?: (pct: number) => void
): Promise<ProcessingReport> {
  if (specs.length === 0) throw new Error('At least one page must remain in the output PDF.');
  const primaryDoc = await PDFDocument.load(await primaryFile.arrayBuffer());
  const extraDocs: Record<string, PDFDocument> = {};
  for (const [k, f] of Object.entries(extraFiles)) {
    extraDocs[k] = await PDFDocument.load(await f.arrayBuffer());
  }

  const outDoc = await PDFDocument.create();
  for (let i = 0; i < specs.length; i++) {
    const spec = specs[i];
    if (spec.source === 'blank') {
      outDoc.addPage([595.28, 841.89]);
    } else if (spec.source === 'extra' && spec.extraFileKey && extraDocs[spec.extraFileKey]) {
      const [copied] = await outDoc.copyPages(extraDocs[spec.extraFileKey], [spec.sourceIndex]);
      if (spec.rotation) copied.setRotation(degrees((copied.getRotation().angle + spec.rotation) % 360));
      outDoc.addPage(copied);
    } else {
      const [copied] = await outDoc.copyPages(primaryDoc, [spec.sourceIndex]);
      if (spec.rotation) copied.setRotation(degrees((copied.getRotation().angle + spec.rotation) % 360));
      outDoc.addPage(copied);
    }
    onProgress?.(Math.round(((i + 1) / specs.length) * 95));
  }

  const bytes = await outDoc.save();
  const blob = new Blob([bytes as BlobPart], { type: 'application/pdf' });
  onProgress?.(100);
  return {
    outputs: [
      {
        id: 'organized_pdf',
        name: `${stripExt(primaryFile.name)}_organized.pdf`,
        blob,
        mimeType: 'application/pdf',
        size: blob.size,
      },
    ],
    stats: [{ label: 'Output Pages', value: String(outDoc.getPageCount()) }],
  };
}

export async function cropAndResizePdf(
  file: File,
  options: {
    cropTopPt: number;
    cropRightPt: number;
    cropBottomPt: number;
    cropLeftPt: number;
    targetSize: 'keep' | 'A4' | 'Letter' | 'Legal';
    orientation: 'keep' | 'portrait' | 'landscape';
  }
): Promise<ProcessingReport> {
  const doc = await PDFDocument.load(await file.arrayBuffer());
  const pages = doc.getPages();
  const sizeMap: Record<string, [number, number]> = {
    A4: [595.28, 841.89],
    Letter: [612, 792],
    Legal: [612, 1008],
  };

  for (const page of pages) {
    const { width, height } = page.getSize();
    const x = Math.max(0, options.cropLeftPt);
    const y = Math.max(0, options.cropBottomPt);
    const w = Math.max(72, width - options.cropLeftPt - options.cropRightPt);
    const h = Math.max(72, height - options.cropTopPt - options.cropBottomPt);

    if (options.cropTopPt || options.cropRightPt || options.cropBottomPt || options.cropLeftPt) {
      page.setCropBox(x, y, w, h);
      page.setMediaBox(x, y, w, h);
    }

    if (options.targetSize !== 'keep') {
      let [tw, th] = sizeMap[options.targetSize];
      if (options.orientation === 'landscape') [tw, th] = [Math.max(tw, th), Math.min(tw, th)];
      if (options.orientation === 'portrait') [tw, th] = [Math.min(tw, th), Math.max(tw, th)];
      const cur = page.getSize();
      const sx = tw / cur.width;
      const sy = th / cur.height;
      const s = Math.min(sx, sy);
      page.scaleContent(s, s);
      page.setSize(tw, th);
    } else if (options.orientation === 'landscape' && width < height) {
      page.setRotation(degrees((page.getRotation().angle + 90) % 360));
    } else if (options.orientation === 'portrait' && width > height) {
      page.setRotation(degrees((page.getRotation().angle + 90) % 360));
    }
  }

  const bytes = await doc.save();
  const blob = new Blob([bytes as BlobPart], { type: 'application/pdf' });
  return {
    outputs: [
      {
        id: 'cropped_pdf',
        name: `${stripExt(file.name)}_formatted.pdf`,
        blob,
        mimeType: 'application/pdf',
        size: blob.size,
      },
    ],
    stats: [{ label: 'Pages Formatted', value: String(pages.length) }],
  };
}

export async function removeBlankPdfPages(
  file: File,
  whiteThreshold = 0.992,
  onProgress?: (pct: number) => void
): Promise<ProcessingReport> {
  const ab = await file.arrayBuffer();
  const pdfJsDoc = await loadPdfJsDocument(ab);
  const srcDoc = await PDFDocument.load(ab);
  const keepIndices: number[] = [];
  const removedPages: number[] = [];

  for (let i = 1; i <= pdfJsDoc.numPages; i++) {
    const canvas = await renderPdfPageToCanvas(pdfJsDoc, i, 0.35);
    const ctx = canvas.getContext('2d')!;
    const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
    let whitePixels = 0;
    const totalPixels = canvas.width * canvas.height;
    for (let p = 0; p < data.length; p += 4) {
      if (data[p] > 245 && data[p + 1] > 245 && data[p + 2] > 245) {
        whitePixels += 1;
      }
    }
    const whiteRatio = whitePixels / Math.max(1, totalPixels);
    if (whiteRatio >= whiteThreshold) {
      removedPages.push(i);
    } else {
      keepIndices.push(i - 1);
    }
    onProgress?.(Math.round((i / pdfJsDoc.numPages) * 90));
  }

  if (keepIndices.length === 0) {
    throw new Error('All pages appeared blank under the current sensitivity threshold. Try raising the threshold.');
  }

  const outDoc = await PDFDocument.create();
  const copied = await outDoc.copyPages(srcDoc, keepIndices);
  copied.forEach((p) => outDoc.addPage(p));
  const bytes = await outDoc.save();
  const blob = new Blob([bytes as BlobPart], { type: 'application/pdf' });
  onProgress?.(100);

  return {
    outputs: [
      {
        id: 'cleaned_pdf',
        name: `${stripExt(file.name)}_no_blanks.pdf`,
        blob,
        mimeType: 'application/pdf',
        size: blob.size,
      },
    ],
    stats: [
      { label: 'Original Pages', value: String(pdfJsDoc.numPages) },
      { label: 'Blank Pages Removed', value: String(removedPages.length) },
      { label: 'Remaining Pages', value: String(keepIndices.length) },
    ],
    warnings:
      removedPages.length === 0
        ? ['No completely blank pages were detected in this PDF.']
        : [`Removed blank page(s): ${removedPages.join(', ')}`],
  };
}

export async function compareTwoPdfs(fileA: File, fileB: File) {
  const [contentA, contentB] = await Promise.all([
    extractPdfStructuredContent(fileA),
    extractPdfStructuredContent(fileB),
  ]);
  const textA = contentA.map((p) => `[Page ${p.pageNumber}]\n${p.fullText}`).join('\n\n');
  const textB = contentB.map((p) => `[Page ${p.pageNumber}]\n${p.fullText}`).join('\n\n');
  const diff = diffLines(textA, textB);
  const added = diff.filter((d) => d.added).reduce((s, d) => s + (d.count || 0), 0);
  const removed = diff.filter((d) => d.removed).reduce((s, d) => s + (d.count || 0), 0);
  return {
    pagesA: contentA.length,
    pagesB: contentB.length,
    addedLines: added,
    removedLines: removed,
    diff,
  };
}

export async function scrubPdfMetadata(file: File): Promise<ProcessingReport> {
  const doc = await PDFDocument.load(await file.arrayBuffer());
  doc.setTitle('');
  doc.setAuthor('');
  doc.setSubject('');
  doc.setKeywords([]);
  doc.setCreator('');
  doc.setProducer('');
  const bytes = await doc.save();
  const blob = new Blob([bytes as BlobPart], { type: 'application/pdf' });
  return {
    outputs: [
      {
        id: 'scrubbed_pdf',
        name: `${stripExt(file.name)}_clean_metadata.pdf`,
        blob,
        mimeType: 'application/pdf',
        size: blob.size,
      },
    ],
    stats: [
      { label: 'Metadata Fields Cleared', value: 'Title, Author, Subject, Keywords, Creator, Producer' },
    ],
  };
}

export interface RedactionBox {
  id: string;
  pageNumber: number; // 1-based
  xRatio: number; // 0..1
  yRatio: number; // 0..1 (from top)
  wRatio: number;
  hRatio: number;
}

/**
 * Permanently redacts PDF pages by burning black rectangles into high-DPI flattened rasters
 * and replacing those pages so zero underlying text stream remains recoverable.
 */
export async function permanentlyRedactPdf(
  file: File,
  boxes: RedactionBox[],
  onProgress?: (pct: number) => void
): Promise<ProcessingReport> {
  if (boxes.length === 0) throw new Error('Draw at least one redaction box on the document first.');
  const ab = await file.arrayBuffer();
  const pdfJsDoc = await loadPdfJsDocument(ab);
  const srcDoc = await PDFDocument.load(ab);
  const outDoc = await PDFDocument.create();

  const boxesByPage = new Map<number, RedactionBox[]>();
  for (const b of boxes) {
    const arr = boxesByPage.get(b.pageNumber) || [];
    arr.push(b);
    boxesByPage.set(b.pageNumber, arr);
  }

  for (let p = 1; p <= pdfJsDoc.numPages; p++) {
    const pageBoxes = boxesByPage.get(p);
    if (!pageBoxes || pageBoxes.length === 0) {
      const [copied] = await outDoc.copyPages(srcDoc, [p - 1]);
      outDoc.addPage(copied);
    } else {
      // Rasterize at 2.2x (~158 DPI), burn black redaction pixels directly, embed as fresh flat page
      const canvas = await renderPdfPageToCanvas(pdfJsDoc, p, 2.2);
      const ctx = canvas.getContext('2d')!;
      ctx.fillStyle = '#000000';
      for (const b of pageBoxes) {
        ctx.fillRect(
          b.xRatio * canvas.width,
          b.yRatio * canvas.height,
          b.wRatio * canvas.width,
          b.hRatio * canvas.height
        );
      }
      const pngBlob = await new Promise<Blob>((resolve, reject) =>
        canvas.toBlob((bl) => (bl ? resolve(bl) : reject(new Error('Redaction render failed'))), 'image/png')
      );
      const embedded = await outDoc.embedPng(new Uint8Array(await pngBlob.arrayBuffer()));
      const origPage = srcDoc.getPage(p - 1);
      const { width, height } = origPage.getSize();
      const freshPage = outDoc.addPage([width, height]);
      freshPage.drawImage(embedded, { x: 0, y: 0, width, height });
    }
    onProgress?.(Math.round((p / pdfJsDoc.numPages) * 95));
  }

  const bytes = await outDoc.save();
  const blob = new Blob([bytes as BlobPart], { type: 'application/pdf' });
  onProgress?.(100);
  return {
    outputs: [
      {
        id: 'redacted_pdf',
        name: `${stripExt(file.name)}_redacted.pdf`,
        blob,
        mimeType: 'application/pdf',
        size: blob.size,
      },
    ],
    stats: [
      { label: 'Redaction Regions', value: String(boxes.length) },
      { label: 'Pages Flattened', value: String(boxesByPage.size) },
      { label: 'Text Recovery', value: 'Permanently Removed' },
    ],
  };
}
