import { PDFDocument, rgb, StandardFonts } from 'pdf-lib';
import Tesseract from 'tesseract.js';
import type { OutputFileResult } from '../types/platform';
import { buildDocxFromText } from './documentService';

export const OCR_LANGUAGES = [
  { code: 'eng', label: 'English' },
  { code: 'hin', label: 'Hindi (हिन्दी)' },
  { code: 'deu', label: 'German (Deutsch)' },
  { code: 'fra', label: 'French (Français)' },
  { code: 'spa', label: 'Spanish (Español)' },
  { code: 'ara', label: 'Arabic (العربية)' },
  { code: 'ita', label: 'Italian (Italiano)' },
  { code: 'por', label: 'Portuguese (Português)' },
  { code: 'chi_sim', label: 'Chinese Simplified' },
  { code: 'jpn', label: 'Japanese (日本語)' },
];

export interface ScanPreprocessOptions {
  deskewDeg: number;
  removeShadows: boolean;
  enhanceContrast: boolean;
  blackAndWhite: boolean;
  autoCrop: boolean;
}

/**
 * Applies real canvas document-scanner enhancements: deskew rotation, shadow removal via local
 * contrast stretch, auto-crop border trim, and high-contrast B&W scan filter.
 */
export function preprocessScanCanvas(
  source: HTMLImageElement | HTMLCanvasElement,
  options: ScanPreprocessOptions
): HTMLCanvasElement {
  const srcW = source instanceof HTMLImageElement ? source.naturalWidth : source.width;
  const srcH = source instanceof HTMLImageElement ? source.naturalHeight : source.height;

  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, srcW);
  canvas.height = Math.max(1, srcH);
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  // Deskew rotation
  ctx.save();
  ctx.translate(canvas.width / 2, canvas.height / 2);
  ctx.rotate((options.deskewDeg * Math.PI) / 180);
  ctx.drawImage(source, -srcW / 2, -srcH / 2, srcW, srcH);
  ctx.restore();

  if (options.removeShadows || options.enhanceContrast || options.blackAndWhite) {
    const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const d = imgData.data;

    // Estimate background illumination (90th percentile brightness) for shadow flattening
    let sumLuma = 0;
    for (let i = 0; i < d.length; i += 16) {
      sumLuma += 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
    }
    const meanLuma = sumLuma / Math.max(1, d.length / 16);
    const gain = options.removeShadows ? Math.min(1.65, 232 / Math.max(90, meanLuma)) : 1;

    for (let i = 0; i < d.length; i += 4) {
      let r = Math.min(255, d[i] * gain);
      let g = Math.min(255, d[i + 1] * gain);
      let b = Math.min(255, d[i + 2] * gain);

      if (options.enhanceContrast) {
        const factor = 1.32;
        r = Math.min(255, Math.max(0, (r - 128) * factor + 128));
        g = Math.min(255, Math.max(0, (g - 128) * factor + 128));
        b = Math.min(255, Math.max(0, (b - 128) * factor + 128));
      }

      if (options.blackAndWhite) {
        const luma = 0.299 * r + 0.587 * g + 0.114 * b;
        const v = luma > 165 ? 255 : luma < 85 ? 0 : luma;
        r = g = b = v;
      }

      d[i] = r;
      d[i + 1] = g;
      d[i + 2] = b;
    }
    ctx.putImageData(imgData, 0, 0);
  }

  // Auto-crop near-white or dark scanner margins
  if (options.autoCrop && canvas.width > 40 && canvas.height > 40) {
    const { data, width, height } = ctx.getImageData(0, 0, canvas.width, canvas.height);
    let top = 0, bottom = height - 1, left = 0, right = width - 1;
    const isContentPixel = (x: number, y: number) => {
      const idx = (y * width + x) * 4;
      const luma = 0.299 * data[idx] + 0.587 * data[idx + 1] + 0.114 * data[idx + 2];
      return luma < 238 && luma > 18;
    };

    const scanRow = (y: number) => {
      let hits = 0;
      for (let x = 0; x < width; x += 4) if (isContentPixel(x, y)) hits++;
      return hits > 2;
    };
    const scanCol = (x: number) => {
      let hits = 0;
      for (let y = 0; y < height; y += 4) if (isContentPixel(x, y)) hits++;
      return hits > 2;
    };

    while (top < height * 0.35 && !scanRow(top)) top++;
    while (bottom > height * 0.65 && !scanRow(bottom)) bottom--;
    while (left < width * 0.35 && !scanCol(left)) left++;
    while (right > width * 0.65 && !scanCol(right)) right--;

    const pad = 12;
    const cx = Math.max(0, left - pad);
    const cy = Math.max(0, top - pad);
    const cw = Math.min(width - cx, right - left + pad * 2);
    const ch = Math.min(height - cy, bottom - top + pad * 2);
    if (cw > 60 && ch > 60) {
      const cropped = document.createElement('canvas');
      cropped.width = cw;
      cropped.height = ch;
      cropped.getContext('2d')!.drawImage(canvas, cx, cy, cw, ch, 0, 0, cw, ch);
      return cropped;
    }
  }

  return canvas;
}

export interface OcrWordBox {
  text: string;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export interface OcrRecognitionResult {
  text: string;
  confidence: number;
  mode: 'printed' | 'handwriting';
  words: OcrWordBox[];
  warning?: string;
}

export async function runPrintedOcr(
  source: HTMLCanvasElement | Blob | string,
  language: string,
  onProgress?: (pct: number, status: string) => void
): Promise<OcrRecognitionResult> {
  const result = await Tesseract.recognize(source, language, {
    logger: (m) => {
      if (m.status) {
        onProgress?.(Math.round((m.progress || 0) * 100), m.status);
      }
    },
  });

  const text = (result.data.text || '').trim();
  const confidence = Math.round(result.data.confidence || 0);

  // Extract word bounding boxes if present in Tesseract v7 blocks/paragraphs/lines
  const words: OcrWordBox[] = [];
  const dataAny = result.data as unknown as {
    words?: Array<{ text: string; bbox: { x0: number; y0: number; x1: number; y1: number } }>;
    blocks?: Array<{
      paragraphs?: Array<{
        lines?: Array<{
          words?: Array<{ text: string; bbox: { x0: number; y0: number; x1: number; y1: number } }>;
        }>;
      }>;
    }>;
  };

  if (Array.isArray(dataAny.words)) {
    for (const w of dataAny.words) {
      if (w.text?.trim() && w.bbox) {
        words.push({ text: w.text, ...w.bbox });
      }
    }
  } else if (Array.isArray(dataAny.blocks)) {
    for (const block of dataAny.blocks) {
      for (const para of block.paragraphs || []) {
        for (const line of para.lines || []) {
          for (const w of line.words || []) {
            if (w.text?.trim() && w.bbox) {
              words.push({ text: w.text, ...w.bbox });
            }
          }
        }
      }
    }
  }

  let warning: string | undefined;
  if (confidence > 0 && confidence < 65) {
    warning = `Low printed-OCR confidence (${confidence}%). Try enabling shadow removal / contrast enhancement or use Handwriting mode for handwritten notes.`;
  }

  return { text, confidence, mode: 'printed', words, warning };
}

export async function runHandwritingOcr(
  blob: Blob,
  fileName: string,
  language: string
): Promise<OcrRecognitionResult> {
  const fd = new FormData();
  fd.append('file', blob, fileName);
  fd.append('language', language);
  const resp = await fetch('/api/ai/handwriting', { method: 'POST', body: fd });
  if (!resp.ok) {
    const err = await resp.json().catch(() => ({ error: 'Handwriting recognition failed.' }));
    throw new Error(err.error || 'Handwriting recognition failed.');
  }
  const data = (await resp.json()) as { text: string; notes: string };
  return {
    text: data.text,
    confidence: 0,
    mode: 'handwriting',
    words: [],
    warning: data.notes,
  };
}

/**
 * Builds a real Searchable PDF: renders each scanned canvas as the visible page image
 * and embeds an invisible selectable/searchable text layer using pdf-lib.
 */
export async function createSearchablePdfFromPages(
  pages: Array<{ canvas: HTMLCanvasElement; text: string; words: OcrWordBox[] }>,
  filename = 'searchable_scan.pdf'
): Promise<OutputFileResult> {
  const pdfDoc = await PDFDocument.create();
  pdfDoc.setTitle(filename.replace(/\.pdf$/i, ''));
  const font = await pdfDoc.embedFont(StandardFonts.Helvetica);

  const safeAscii = (s: string) => s.replace(/[^\x20-\x7E]/g, ' ').trim();

  for (const p of pages) {
    const jpgBlob = await new Promise<Blob>((resolve, reject) =>
      p.canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Canvas export failed'))), 'image/jpeg', 0.88)
    );
    const embedded = await pdfDoc.embedJpg(new Uint8Array(await jpgBlob.arrayBuffer()));
    // Fit onto standard A4 width (595pt) preserving aspect ratio
    const pageW = 595.28;
    const pageH = (p.canvas.height / Math.max(1, p.canvas.width)) * pageW;
    const page = pdfDoc.addPage([pageW, pageH]);

    // Draw invisible searchable text layer UNDER the scanned page image
    if (p.words.length > 0) {
      const sx = pageW / p.canvas.width;
      const sy = pageH / p.canvas.height;
      for (const w of p.words) {
        const clean = safeAscii(w.text);
        if (!clean) continue;
        const boxH = Math.max(6, (w.y1 - w.y0) * sy);
        const x = w.x0 * sx;
        const y = pageH - w.y1 * sy;
        page.drawText(clean, {
          x,
          y: Math.max(2, y),
          size: Math.min(28, Math.max(6, boxH * 0.85)),
          font,
          color: rgb(1, 1, 1),
          opacity: 0.01,
        });
      }
    } else if (p.text) {
      // Fallback invisible text layer line by line
      const lines = p.text.split(/\r?\n/).slice(0, 80);
      let y = pageH - 24;
      for (const line of lines) {
        const clean = safeAscii(line).slice(0, 110);
        if (clean && y > 10) {
          page.drawText(clean, { x: 20, y, size: 10, font, color: rgb(1, 1, 1), opacity: 0.01 });
        }
        y -= 13;
      }
    }

    // Draw visible scanned image on top
    page.drawImage(embedded, { x: 0, y: 0, width: pageW, height: pageH });
  }

  const bytes = await pdfDoc.save();
  const blob = new Blob([bytes as BlobPart], { type: 'application/pdf' });
  return {
    id: 'searchable_pdf',
    name: filename.endsWith('.pdf') ? filename : `${filename}.pdf`,
    blob,
    mimeType: 'application/pdf',
    size: blob.size,
  };
}

export async function exportOcrToDocx(text: string, title = 'OCR_Extracted_Document') {
  return buildDocxFromText(text, `${title}.docx`, title);
}
