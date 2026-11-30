import {
  degrees,
  PDFCheckBox,
  PDFDocument,
  PDFDropdown,
  PDFName,
  PDFRadioGroup,
  PDFString,
  PDFTextField,
  rgb,
  StandardFonts,
} from 'pdf-lib';
import type { PDFDocumentProxy } from 'pdfjs-dist';

export type EditorTool =
  | 'select'
  | 'edit-text'
  | 'text'
  | 'whiteout'
  | 'image'
  | 'draw'
  | 'highlight'
  | 'underline'
  | 'strike'
  | 'rect'
  | 'circle'
  | 'arrow'
  | 'note'
  | 'stamp'
  | 'signature'
  | 'checkbox'
  | 'textfield'
  | 'link'
  | 'date'
  | 'eraser';

export type FontFamilyChoice = 'helvetica' | 'times' | 'courier';
export type TextAlignChoice = 'left' | 'center' | 'right';

export interface EditorPageSpec {
  id: string;
  /** 1-based page number from the original uploaded PDF, or null for an inserted blank page */
  sourcePage: number | null;
  /** Extra clockwise rotation in degrees (0, 90, 180, 270) */
  rotation: number;
  /** Thumbnail data URL cached asynchronously */
  thumbnail?: string;
}

export interface PdfTextSpanBox {
  id: string;
  str: string;
  x: number; // 0..1 ratio
  y: number; // 0..1 ratio from top
  w: number; // 0..1 ratio
  h: number; // 0..1 ratio
  fontSizePt: number;
  fontFamily: FontFamilyChoice;
  bold: boolean;
  italic: boolean;
}

export interface ExistingPdfFormField {
  name: string;
  kind: 'text' | 'checkbox' | 'dropdown' | 'radio';
  value: string | boolean;
  options?: string[];
}

export interface EditorAnnotation {
  id: string;
  /** References EditorPageSpec.id so annotations stay glued to their page across reorder/insert/delete */
  pageId: string;
  kind: Exclude<EditorTool, 'select' | 'edit-text' | 'eraser'>;
  x: number; // 0..1 ratio
  y: number; // 0..1 ratio from top
  w: number; // 0..1 ratio
  h: number; // 0..1 ratio
  color: string;
  fillColor?: string;
  strokeWidth?: number;
  opacity?: number;
  rotation?: number;
  fontFamily?: FontFamilyChoice;
  fontSize?: number;
  bold?: boolean;
  italic?: boolean;
  align?: TextAlignChoice;
  text?: string;
  /** Original uploaded PDF text before modification (for tracking data edits & undo clarity) */
  originalText?: string;
  /** Original PDF span ID so an edited uploaded line isn't shown twice in Edit Text mode */
  sourceSpanId?: string;
  author?: string;
  resolved?: boolean;
  url?: string;
  imageDataUrl?: string;
  points?: Array<{ x: number; y: number }>;
  checked?: boolean;
  /** True when updating existing PDF text (draws color-matched cover patch behind updated vector text) */
  coverBackground?: boolean;
}

export interface DocumentOverlaysConfig {
  watermarkText: string;
  watermarkOpacity: number;
  watermarkColor: string;
  watermarkAngle: number;
  headerLeft: string;
  headerCenter: string;
  headerRight: string;
  footerLeft: string;
  footerCenter: string;
  footerRight: string;
  addPageNumbers: boolean;
  pageNumberFormat: 'page-x-of-y' | 'x-slash-y' | 'x';
  pageNumberPosition: 'bottom-right' | 'bottom-center' | 'top-right';
  metaTitle: string;
  metaAuthor: string;
  metaSubject: string;
  metaKeywords: string;
}

export const COLOR_SWATCHES = [
  '#0F172A',
  '#1D4ED8',
  '#DC2626',
  '#059669',
  '#D97706',
  '#7C3AED',
  '#475569',
  '#FFFFFF',
];

export const HIGHLIGHT_SWATCHES = [
  '#FACC15',
  '#4ADE80',
  '#38BDF8',
  '#F472B6',
  '#FB923C',
];

export const STAMP_PRESETS: Array<{ label: string; color: string }> = [
  { label: 'APPROVED', color: '#15803D' },
  { label: 'CONFIDENTIAL', color: '#B91C1C' },
  { label: 'DRAFT', color: '#B45309' },
  { label: 'FINAL', color: '#1D4ED8' },
  { label: 'REVIEWED', color: '#0369A1' },
  { label: 'PAID', color: '#047857' },
  { label: 'VOID', color: '#991B1B' },
  { label: 'URGENT', color: '#DC2626' },
];

export function hexToPdfRgb(hex: string) {
  const clean = (hex || '#0F172A').replace('#', '');
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => c + c)
          .join('')
      : clean.padEnd(6, '0');
  const r = parseInt(full.slice(0, 2), 16) || 0;
  const g = parseInt(full.slice(2, 4), 16) || 0;
  const b = parseInt(full.slice(4, 6), 16) || 0;
  return rgb(r / 255, g / 255, b / 255);
}

function rgbToHex(r: number, g: number, b: number): string {
  const clamp = (n: number) => Math.max(0, Math.min(255, Math.round(n)));
  return (
    '#' +
    [clamp(r), clamp(g), clamp(b)]
      .map((v) => v.toString(16).padStart(2, '0'))
      .join('')
      .toUpperCase()
  );
}

export function cssFontForFamily(family?: FontFamilyChoice): string {
  switch (family) {
    case 'times':
      return 'Georgia, "Times New Roman", serif';
    case 'courier':
      return '"JetBrains Mono", "Courier New", monospace';
    default:
      return '"DM Sans", Helvetica, Arial, sans-serif';
  }
}

function detectFontStyle(fontName = '', styleFamily = ''): {
  fontFamily: FontFamilyChoice;
  bold: boolean;
  italic: boolean;
} {
  const combined = `${fontName} ${styleFamily}`.toLowerCase();
  const fontFamily: FontFamilyChoice =
    combined.includes('courier') || combined.includes('mono') || combined.includes('consolas')
      ? 'courier'
      : combined.includes('times') || combined.includes('serif') || combined.includes('georgia') || combined.includes('garamond')
      ? 'times'
      : 'helvetica';
  const bold = /bold|black|heavy|semibold|demi|700|800/.test(combined);
  const italic = /italic|oblique/.test(combined);
  return { fontFamily, bold, italic };
}

/**
 * Samples the rendered PDF canvas around a normalized bounding box to automatically match
 * the original background color (e.g., shaded table cells, tinted headers, paper tone)
 * and original text ink color (e.g., navy headings, white-on-dark labels, red amounts).
 */
export function sampleRegionColorsFromCanvas(
  canvas: HTMLCanvasElement | null,
  box: { x: number; y: number; w: number; h: number }
): { bgHex: string; fgHex: string } {
  if (!canvas || canvas.width === 0 || canvas.height === 0) {
    return { bgHex: '#FFFFFF', fgHex: '#0F172A' };
  }
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return { bgHex: '#FFFFFF', fgHex: '#0F172A' };

  const px = Math.max(0, Math.floor(box.x * canvas.width));
  const py = Math.max(0, Math.floor(box.y * canvas.height));
  const pw = Math.max(4, Math.min(canvas.width - px, Math.ceil(box.w * canvas.width)));
  const ph = Math.max(4, Math.min(canvas.height - py, Math.ceil(box.h * canvas.height)));

  const pad = 3;
  const sx = Math.max(0, px - pad);
  const sy = Math.max(0, py - pad);
  const sw = Math.min(canvas.width - sx, pw + pad * 2);
  const sh = Math.min(canvas.height - sy, ph + pad * 2);

  try {
    const data = ctx.getImageData(sx, sy, sw, sh).data;
    const borderR: number[] = [];
    const borderG: number[] = [];
    const borderB: number[] = [];

    // Sample outer perimeter pixels for true background color
    for (let y = 0; y < sh; y++) {
      for (let x = 0; x < sw; x++) {
        if (x > 1 && x < sw - 2 && y > 1 && y < sh - 2) continue;
        const idx = (y * sw + x) * 4;
        borderR.push(data[idx]);
        borderG.push(data[idx + 1]);
        borderB.push(data[idx + 2]);
      }
    }

    const median = (arr: number[]) => {
      if (!arr.length) return 255;
      const sorted = [...arr].sort((a, b) => a - b);
      return sorted[Math.floor(sorted.length / 2)];
    };

    const bgR = median(borderR);
    const bgG = median(borderG);
    const bgB = median(borderB);
    const bgHex = rgbToHex(bgR, bgG, bgB);

    // Sample interior pixels with highest contrast from background for ink color
    let bestInkR = 0;
    let bestInkG = 0;
    let bestInkB = 0;
    let inkWeight = 0;

    for (let y = 2; y < sh - 2; y += 2) {
      for (let x = 2; x < sw - 2; x += 2) {
        const idx = (y * sw + x) * 4;
        const r = data[idx];
        const g = data[idx + 1];
        const b = data[idx + 2];
        const dist = Math.abs(r - bgR) + Math.abs(g - bgG) + Math.abs(b - bgB);
        if (dist > 95) {
          bestInkR += r * dist;
          bestInkG += g * dist;
          bestInkB += b * dist;
          inkWeight += dist;
        }
      }
    }

    let fgHex = '#0F172A';
    if (inkWeight > 0) {
      fgHex = rgbToHex(bestInkR / inkWeight, bestInkG / inkWeight, bestInkB / inkWeight);
    } else {
      const bgLum = 0.299 * bgR + 0.587 * bgG + 0.114 * bgB;
      fgHex = bgLum < 128 ? '#FFFFFF' : '#0F172A';
    }

    return { bgHex, fgHex };
  } catch {
    return { bgHex: '#FFFFFF', fgHex: '#0F172A' };
  }
}

/**
 * Extracts and intelligently merges PDF.js text fragments on the same baseline
 * into natural editable lines / table cells so users can click and update uploaded PDF data cleanly.
 */
export async function extractPdfPageTextBoxes(
  pdfJs: PDFDocumentProxy,
  pageNumber: number,
  extraRotation = 0
): Promise<PdfTextSpanBox[]> {
  const page = await pdfJs.getPage(pageNumber);
  const totalRotation = (page.rotate + extraRotation) % 360;
  const viewport = page.getViewport({ scale: 1, rotation: totalRotation });
  const content = await page.getTextContent();
  const styles = (content.styles || {}) as Record<string, { fontFamily?: string }>;

  interface RawFragment {
    str: string;
    tx: number;
    ty: number;
    width: number;
    fontHeight: number;
    fontFamily: FontFamilyChoice;
    bold: boolean;
    italic: boolean;
  }

  const fragments: RawFragment[] = [];

  for (let i = 0; i < content.items.length; i++) {
    const item = content.items[i] as {
      str?: string;
      transform?: number[];
      width?: number;
      height?: number;
      fontName?: string;
    };
    if (!item.str || !item.transform) continue;
    if (item.str.trim().length === 0) continue;

    const [a, b, c, d, e, f] = item.transform;
    const [va, vb, vc, vd, ve, vf] = viewport.transform;
    const tx = va * e + vc * f + ve;
    const ty = vb * e + vd * f + vf;
    const fontHeight = Math.hypot(a, b) || Math.hypot(c, d) || item.height || 12;
    const width = Math.max(item.width || item.str.length * fontHeight * 0.5, fontHeight * 0.45);
    const styleInfo = detectFontStyle(item.fontName || '', styles[item.fontName || '']?.fontFamily || '');

    fragments.push({
      str: item.str,
      tx,
      ty,
      width,
      fontHeight,
      ...styleInfo,
    });
  }

  // Sort top-to-bottom, left-to-right
  fragments.sort((u, v) => {
    const yDiff = u.ty - v.ty;
    if (Math.abs(yDiff) > Math.min(u.fontHeight, v.fontHeight) * 0.45) return yDiff;
    return u.tx - v.tx;
  });

  // Merge adjacent fragments on the same baseline into natural editable lines / cells
  const merged: Array<{
    str: string;
    minX: number;
    maxX: number;
    ty: number;
    fontHeight: number;
    fontFamily: FontFamilyChoice;
    bold: boolean;
    italic: boolean;
  }> = [];

  for (const frag of fragments) {
    const prev = merged[merged.length - 1];
    const sameLine =
      prev &&
      Math.abs(frag.ty - prev.ty) <= Math.max(prev.fontHeight, frag.fontHeight) * 0.42 &&
      Math.abs(frag.fontHeight - prev.fontHeight) <= Math.max(2.5, prev.fontHeight * 0.25);

    const gap = prev ? frag.tx - prev.maxX : Infinity;
    // Keep separate columns/table cells independent (don't merge across large tab gaps!)
    const closeHorizontally = prev && gap >= -frag.fontHeight * 0.4 && gap <= frag.fontHeight * 1.35;

    if (sameLine && closeHorizontally) {
      const needsSpace = gap > frag.fontHeight * 0.16 && !prev.str.endsWith(' ') && !frag.str.startsWith(' ');
      prev.str = prev.str + (needsSpace ? ' ' : '') + frag.str;
      prev.maxX = Math.max(prev.maxX, frag.tx + frag.width);
    } else {
      merged.push({
        str: frag.str,
        minX: frag.tx,
        maxX: frag.tx + frag.width,
        ty: frag.ty,
        fontHeight: frag.fontHeight,
        fontFamily: frag.fontFamily,
        bold: frag.bold,
        italic: frag.italic,
      });
    }
  }

  return merged
    .map((m, idx) => {
      const cleanStr = m.str.trim();
      if (!cleanStr) return null;
      const boxW = Math.max(m.maxX - m.minX, m.fontHeight * 0.8);
      const boxH = Math.max(m.fontHeight * 1.24, 11);

      const x = Math.max(0, Math.min(0.98, m.minX / viewport.width));
      const y = Math.max(0, Math.min(0.98, (m.ty - m.fontHeight * 0.94) / viewport.height));
      const w = Math.max(0.025, Math.min(1 - x, boxW / viewport.width));
      const h = Math.max(0.015, Math.min(1 - y, boxH / viewport.height));

      return {
        id: `line_${pageNumber}_${idx}`,
        str: cleanStr,
        x,
        y,
        w,
        h,
        fontSizePt: Math.max(7, Math.min(48, Math.round(m.fontHeight))),
        fontFamily: m.fontFamily,
        bold: m.bold,
        italic: m.italic,
      };
    })
    .filter((x): x is PdfTextSpanBox => x !== null);
}

/**
 * Reads existing fillable AcroForm fields from an uploaded PDF so users can update
 * their real values directly and write them back into the exported PDF.
 */
export async function extractExistingPdfFormFields(
  pdfBytes: ArrayBuffer
): Promise<ExistingPdfFormField[]> {
  try {
    const doc = await PDFDocument.load(pdfBytes, { ignoreEncryption: true });
    const form = doc.getForm();
    const fields = form.getFields();
    const out: ExistingPdfFormField[] = [];

    for (const field of fields) {
      const name = field.getName();
      if (field instanceof PDFTextField) {
        out.push({
          name,
          kind: 'text',
          value: field.getText() || '',
        });
      } else if (field instanceof PDFCheckBox) {
        out.push({
          name,
          kind: 'checkbox',
          value: field.isChecked(),
        });
      } else if (field instanceof PDFDropdown) {
        out.push({
          name,
          kind: 'dropdown',
          value: field.getSelected()[0] || '',
          options: field.getOptions(),
        });
      } else if (field instanceof PDFRadioGroup) {
        out.push({
          name,
          kind: 'radio',
          value: field.getSelected() || '',
          options: field.getOptions(),
        });
      }
    }
    return out;
  } catch {
    return [];
  }
}

/**
 * Exports the full edited PDF including:
 * - Direct native updates to existing uploaded AcroForm fields
 * - Seamless color-matched updates to static uploaded PDF text
 * - Page operations (reordering, rotation, duplication, deletion, blank page insertion)
 * - Vector annotations, shapes, signatures, links, new AcroForm controls, watermarks, headers/footers, and metadata
 */
export async function exportEditedPdf(params: {
  sourceFile: File;
  pages: EditorPageSpec[];
  annotations: EditorAnnotation[];
  overlays: DocumentOverlaysConfig;
  existingFormValues?: Record<string, string | boolean>;
}): Promise<{ blob: Blob; pageCount: number; annotationCount: number; formFieldsUpdated: number }> {
  const { sourceFile, pages: pageSpecs, annotations, overlays, existingFormValues = {} } = params;
  const srcDoc = await PDFDocument.load(await sourceFile.arrayBuffer(), {
    ignoreEncryption: true,
  });

  // 1. Update any existing AcroForm fields natively inside srcDoc first
  let formFieldsUpdated = 0;
  try {
    const srcForm = srcDoc.getForm();
    const srcFields = srcForm.getFields();
    for (const field of srcFields) {
      const name = field.getName();
      if (!(name in existingFormValues)) continue;
      const val = existingFormValues[name];
      if (field instanceof PDFTextField && typeof val === 'string') {
        field.setText(val);
        formFieldsUpdated++;
      } else if (field instanceof PDFCheckBox && typeof val === 'boolean') {
        if (val) field.check();
        else field.uncheck();
        formFieldsUpdated++;
      } else if (field instanceof PDFDropdown && typeof val === 'string' && val) {
        field.select(val);
        formFieldsUpdated++;
      } else if (field instanceof PDFRadioGroup && typeof val === 'string' && val) {
        field.select(val);
        formFieldsUpdated++;
      }
    }
  } catch {
    // PDF may not contain an AcroForm dictionary
  }

  // Check if page structure (order/count/blanks) was untouched -> if untouched, edit srcDoc directly
  // so existing AcroForms, bookmarks, and interactive objects remain 100% preserved!
  const structureUnchanged =
    pageSpecs.length === srcDoc.getPageCount() &&
    pageSpecs.every((spec, idx) => spec.sourcePage === idx + 1);

  const outDoc = structureUnchanged ? srcDoc : await PDFDocument.create();

  // Embed full standard font matrix (Helvetica, Times Roman, Courier — regular/bold/italic/boldItalic)
  const fonts = {
    helvetica: {
      regular: await outDoc.embedFont(StandardFonts.Helvetica),
      bold: await outDoc.embedFont(StandardFonts.HelveticaBold),
      italic: await outDoc.embedFont(StandardFonts.HelveticaOblique),
      boldItalic: await outDoc.embedFont(StandardFonts.HelveticaBoldOblique),
    },
    times: {
      regular: await outDoc.embedFont(StandardFonts.TimesRoman),
      bold: await outDoc.embedFont(StandardFonts.TimesRomanBold),
      italic: await outDoc.embedFont(StandardFonts.TimesRomanItalic),
      boldItalic: await outDoc.embedFont(StandardFonts.TimesRomanBoldItalic),
    },
    courier: {
      regular: await outDoc.embedFont(StandardFonts.Courier),
      bold: await outDoc.embedFont(StandardFonts.CourierBold),
      italic: await outDoc.embedFont(StandardFonts.CourierOblique),
      boldItalic: await outDoc.embedFont(StandardFonts.CourierBoldOblique),
    },
  };

  const pickFont = (family?: FontFamilyChoice, bold?: boolean, italic?: boolean) => {
    const group = fonts[family || 'helvetica'] || fonts.helvetica;
    if (bold && italic) return group.boldItalic;
    if (bold) return group.bold;
    if (italic) return group.italic;
    return group.regular;
  };

  if (overlays.metaTitle.trim()) outDoc.setTitle(overlays.metaTitle.trim());
  if (overlays.metaAuthor.trim()) outDoc.setAuthor(overlays.metaAuthor.trim());
  if (overlays.metaSubject.trim()) outDoc.setSubject(overlays.metaSubject.trim());
  if (overlays.metaKeywords.trim()) {
    outDoc.setKeywords(
      overlays.metaKeywords
        .split(',')
        .map((k) => k.trim())
        .filter(Boolean)
    );
  }
  outDoc.setProducer('DocuMaster PDF Studio');

  const safeAscii = (s: string) => s.replace(/[^\x20-\x7E\n]/g, '?');
  const form = outDoc.getForm();
  const defaultSize =
    srcDoc.getPageCount() > 0 ? srcDoc.getPage(0).getSize() : { width: 595, height: 842 };

  const builtPages: Array<{ spec: EditorPageSpec; pdfPage: ReturnType<PDFDocument['addPage']> }> =
    [];

  if (structureUnchanged) {
    const existingPages = outDoc.getPages();
    pageSpecs.forEach((spec, idx) => {
      const p = existingPages[idx];
      if (spec.rotation) {
        const baseRot = p.getRotation().angle || 0;
        p.setRotation(degrees((baseRot + spec.rotation) % 360));
      }
      builtPages.push({ spec, pdfPage: p });
    });
  } else {
    for (const spec of pageSpecs) {
      if (spec.sourcePage === null) {
        const blank = outDoc.addPage([defaultSize.width, defaultSize.height]);
        if (spec.rotation) blank.setRotation(degrees(spec.rotation % 360));
        builtPages.push({ spec, pdfPage: blank });
      } else {
        const idx = spec.sourcePage - 1;
        if (idx < 0 || idx >= srcDoc.getPageCount()) continue;
        const [copied] = await outDoc.copyPages(srcDoc, [idx]);
        const baseRot = copied.getRotation().angle || 0;
        copied.setRotation(degrees((baseRot + spec.rotation) % 360));
        outDoc.addPage(copied);
        builtPages.push({ spec, pdfPage: copied });
      }
    }
  }

  const totalPages = builtPages.length;

  for (let pIdx = 0; pIdx < builtPages.length; pIdx++) {
    const { spec, pdfPage: page } = builtPages[pIdx];
    const { width, height } = page.getSize();
    const uiFont = fonts.helvetica.regular;
    const uiBold = fonts.helvetica.bold;

    // 1. Document-wide watermark
    if (overlays.watermarkText.trim()) {
      const wm = safeAscii(overlays.watermarkText.trim().slice(0, 60));
      const wmSize = Math.min(54, Math.max(24, width / 10));
      const tw = uiBold.widthOfTextAtSize(wm, wmSize);
      page.drawText(wm, {
        x: Math.max(30, (width - tw * 0.7) / 2),
        y: height * 0.44,
        size: wmSize,
        font: uiBold,
        color: hexToPdfRgb(overlays.watermarkColor || '#64748B'),
        opacity: Math.max(0.05, Math.min(0.85, overlays.watermarkOpacity)),
        rotate: degrees(overlays.watermarkAngle || 35),
      });
    }

    // 2. Document-wide Headers & Footers
    const hfColor = rgb(0.32, 0.36, 0.42);
    const hfSize = 9;
    if (overlays.headerLeft.trim()) {
      page.drawText(safeAscii(overlays.headerLeft.trim()), { x: 36, y: height - 22, size: hfSize, font: uiFont, color: hfColor });
    }
    if (overlays.headerCenter.trim()) {
      const txt = safeAscii(overlays.headerCenter.trim());
      const tw = uiFont.widthOfTextAtSize(txt, hfSize);
      page.drawText(txt, { x: (width - tw) / 2, y: height - 22, size: hfSize, font: uiFont, color: hfColor });
    }
    if (overlays.headerRight.trim()) {
      const txt = safeAscii(overlays.headerRight.trim());
      const tw = uiFont.widthOfTextAtSize(txt, hfSize);
      page.drawText(txt, { x: width - tw - 36, y: height - 22, size: hfSize, font: uiFont, color: hfColor });
    }
    if (overlays.footerLeft.trim()) {
      page.drawText(safeAscii(overlays.footerLeft.trim()), { x: 36, y: 16, size: hfSize, font: uiFont, color: hfColor });
    }
    if (overlays.footerCenter.trim()) {
      const txt = safeAscii(overlays.footerCenter.trim());
      const tw = uiFont.widthOfTextAtSize(txt, hfSize);
      page.drawText(txt, { x: (width - tw) / 2, y: 16, size: hfSize, font: uiFont, color: hfColor });
    }
    if (overlays.footerRight.trim()) {
      const txt = safeAscii(overlays.footerRight.trim());
      const tw = uiFont.widthOfTextAtSize(txt, hfSize);
      page.drawText(txt, { x: width - tw - 36, y: 16, size: hfSize, font: uiFont, color: hfColor });
    }

    // 3. Page Numbers
    if (overlays.addPageNumbers) {
      const lbl =
        overlays.pageNumberFormat === 'x-slash-y'
          ? `${pIdx + 1} / ${totalPages}`
          : overlays.pageNumberFormat === 'x'
          ? `${pIdx + 1}`
          : `Page ${pIdx + 1} of ${totalPages}`;
      const tw = uiFont.widthOfTextAtSize(lbl, hfSize);
      const numX =
        overlays.pageNumberPosition === 'bottom-center'
          ? (width - tw) / 2
          : width - tw - 36;
      const numY = overlays.pageNumberPosition === 'top-right' ? height - 22 : 16;
      page.drawText(lbl, { x: numX, y: numY, size: hfSize, font: uiFont, color: hfColor });
    }

    // 4. Page Annotations & Uploaded Data Updates
    const pageAnns = annotations.filter((a) => a.pageId === spec.id);
    for (const ann of pageAnns) {
      const x = ann.x * width;
      const topY = height - ann.y * height;
      const w = ann.w * width;
      const h = ann.h * height;
      const color = hexToPdfRgb(ann.color);
      const opacity = ann.opacity !== undefined ? Math.max(0.05, Math.min(1, ann.opacity)) : 1;
      const strokeW = ann.strokeWidth ?? 2;

      if (ann.kind === 'whiteout') {
        page.drawRectangle({
          x,
          y: topY - h,
          width: w,
          height: h,
          color: hexToPdfRgb(ann.fillColor || '#FFFFFF'),
          opacity,
        });
      } else if (ann.kind === 'text' || ann.kind === 'date' || ann.kind === 'link') {
        if (ann.coverBackground || (ann.fillColor && ann.fillColor !== 'transparent')) {
          page.drawRectangle({
            x: x - 2,
            y: topY - h - 2,
            width: Math.max(w + 4, 24),
            height: Math.max(h + 4, (ann.fontSize || 14) + 5),
            color: hexToPdfRgb(
              ann.fillColor && ann.fillColor !== 'transparent' ? ann.fillColor : '#FFFFFF'
            ),
            opacity: 1,
          });
        }
        const size = ann.fontSize || 14;
        const usedFont = pickFont(ann.fontFamily, ann.bold || ann.kind === 'link', ann.italic);
        const rawLines = safeAscii(ann.text || '').split('\n');
        const lineHeight = size * 1.25;
        const textColor = ann.kind === 'link' ? rgb(0.11, 0.3, 0.85) : color;

        rawLines.forEach((line, li) => {
          const lineW = usedFont.widthOfTextAtSize(line, size);
          const drawX =
            ann.align === 'center'
              ? x + Math.max(0, (w - lineW) / 2)
              : ann.align === 'right'
              ? x + Math.max(0, w - lineW)
              : x;
          const drawY = topY - size - li * lineHeight;
          page.drawText(line, {
            x: drawX,
            y: drawY,
            size,
            font: usedFont,
            color: textColor,
            opacity,
          });
          if (ann.kind === 'link') {
            page.drawLine({
              start: { x: drawX, y: drawY - 2 },
              end: { x: drawX + lineW, y: drawY - 2 },
              thickness: 1,
              color: textColor,
            });
          }
        });

        // Embed real clickable PDF URI link annotation for link overlays
        if (ann.kind === 'link' && ann.url && /^https?:\/\//i.test(ann.url.trim())) {
          const linkW = Math.max(
            w,
            usedFont.widthOfTextAtSize(safeAscii(ann.text || ann.url), size)
          );
          const linkH = Math.max(size + 6, h);
          const linkAnnot = outDoc.context.obj({
            Type: 'Annot',
            Subtype: 'Link',
            Rect: [x, topY - linkH, x + linkW, topY],
            Border: [0, 0, 0],
            A: {
              Type: 'Action',
              S: 'URI',
              URI: PDFString.of(ann.url.trim()),
            },
          });
          const existingAnnots = page.node.lookup(PDFName.of('Annots'));
          if (existingAnnots && 'push' in existingAnnots && typeof existingAnnots.push === 'function') {
            (existingAnnots as { push: (v: unknown) => void }).push(outDoc.context.register(linkAnnot));
          } else {
            page.node.set(
              PDFName.of('Annots'),
              outDoc.context.obj([outDoc.context.register(linkAnnot)])
            );
          }
        }
      } else if (ann.kind === 'stamp') {
        const label = safeAscii((ann.text || 'APPROVED').toUpperCase());
        const size = ann.fontSize || 14;
        const tw = uiBold.widthOfTextAtSize(label, size);
        const boxW = Math.max(w, tw + 24);
        const boxH = Math.max(h, size + 16);
        page.drawRectangle({
          x,
          y: topY - boxH,
          width: boxW,
          height: boxH,
          borderColor: color,
          borderWidth: 2.2,
          opacity,
        });
        page.drawText(label, {
          x: x + (boxW - tw) / 2,
          y: topY - boxH + (boxH - size) / 2 + 2,
          size,
          font: uiBold,
          color,
          opacity,
        });
      } else if (ann.kind === 'note') {
        const boxW = Math.max(150, w);
        const boxH = Math.max(54, h);
        page.drawRectangle({
          x,
          y: topY - boxH,
          width: boxW,
          height: boxH,
          color: rgb(1, 0.96, 0.72),
          borderColor: rgb(0.85, 0.65, 0.1),
          borderWidth: 1,
          opacity,
        });
        const authorLine = safeAscii(ann.author || 'Reviewer');
        page.drawText(authorLine, {
          x: x + 8,
          y: topY - 14,
          size: 8.5,
          font: uiBold,
          color: rgb(0.45, 0.32, 0.02),
        });
        const noteBody = safeAscii(ann.text || 'Comment').slice(0, 120);
        const wrapped: string[] = [];
        for (let ci = 0; ci < noteBody.length; ci += 28) {
          wrapped.push(noteBody.slice(ci, ci + 28));
        }
        wrapped.slice(0, 3).forEach((ln, li) => {
          page.drawText(ln, {
            x: x + 8,
            y: topY - 27 - li * 11,
            size: 9,
            font: uiFont,
            color: rgb(0.18, 0.14, 0.02),
          });
        });
      } else if (ann.kind === 'highlight') {
        page.drawRectangle({
          x,
          y: topY - h,
          width: w,
          height: h,
          color,
          opacity: ann.opacity ?? 0.38,
        });
      } else if (ann.kind === 'underline' || ann.kind === 'strike') {
        const lineY = ann.kind === 'strike' ? topY - h / 2 : topY - h;
        page.drawLine({
          start: { x, y: lineY },
          end: { x: x + w, y: lineY },
          thickness: strokeW,
          color,
          opacity,
        });
      } else if (ann.kind === 'rect') {
        page.drawRectangle({
          x,
          y: topY - h,
          width: w,
          height: h,
          color: ann.fillColor && ann.fillColor !== 'transparent' ? hexToPdfRgb(ann.fillColor) : undefined,
          borderColor: strokeW > 0 ? color : undefined,
          borderWidth: strokeW,
          opacity,
        });
      } else if (ann.kind === 'circle') {
        page.drawEllipse({
          x: x + w / 2,
          y: topY - h / 2,
          xScale: w / 2,
          yScale: h / 2,
          color: ann.fillColor && ann.fillColor !== 'transparent' ? hexToPdfRgb(ann.fillColor) : undefined,
          borderColor: strokeW > 0 ? color : undefined,
          borderWidth: strokeW,
          opacity,
        });
      } else if (ann.kind === 'arrow') {
        const x1 = x;
        const y1 = topY;
        const x2 = x + w;
        const y2 = topY - h;
        page.drawLine({ start: { x: x1, y: y1 }, end: { x: x2, y: y2 }, thickness: strokeW, color, opacity });
        const angle = Math.atan2(y2 - y1, x2 - x1);
        const headLen = 9 + strokeW * 1.4;
        const a1 = angle + Math.PI * 0.82;
        const a2 = angle - Math.PI * 0.82;
        page.drawLine({
          start: { x: x2, y: y2 },
          end: { x: x2 + Math.cos(a1) * headLen, y: y2 + Math.sin(a1) * headLen },
          thickness: strokeW,
          color,
          opacity,
        });
        page.drawLine({
          start: { x: x2, y: y2 },
          end: { x: x2 + Math.cos(a2) * headLen, y: y2 + Math.sin(a2) * headLen },
          thickness: strokeW,
          color,
          opacity,
        });
      } else if (ann.kind === 'draw' && ann.points && ann.points.length > 1) {
        for (let i = 1; i < ann.points.length; i++) {
          const p0 = ann.points[i - 1];
          const p1 = ann.points[i];
          page.drawLine({
            start: { x: p0.x * width, y: height - p0.y * height },
            end: { x: p1.x * width, y: height - p1.y * height },
            thickness: strokeW,
            color,
            opacity,
          });
        }
      } else if ((ann.kind === 'image' || ann.kind === 'signature') && ann.imageDataUrl) {
        const resp = await fetch(ann.imageDataUrl);
        const bytes = new Uint8Array(await resp.arrayBuffer());
        const isPng = ann.imageDataUrl.includes('image/png');
        const embedded = isPng ? await outDoc.embedPng(bytes) : await outDoc.embedJpg(bytes);
        page.drawImage(embedded, { x, y: topY - h, width: w, height: h, opacity });
      } else if (ann.kind === 'checkbox') {
        const size = Math.max(14, Math.min(26, w));
        const cb = form.createCheckBox(`checkbox_${pIdx}_${ann.id}`);
        cb.addToPage(page, { x, y: topY - size, width: size, height: size });
        if (ann.checked) cb.check();
      } else if (ann.kind === 'textfield') {
        const tf = form.createTextField(`field_${pIdx}_${ann.id}`);
        tf.setText(safeAscii(ann.text || ''));
        tf.addToPage(page, { x, y: topY - Math.max(22, h), width: Math.max(100, w), height: Math.max(22, h) });
      }
    }
  }

  // Refresh AcroForm appearance streams if any native fields were updated
  if (formFieldsUpdated > 0) {
    try {
      outDoc.getForm().updateFieldAppearances(fonts.helvetica.regular);
    } catch {
      // Non-fatal if PDF uses custom font appearance streams
    }
  }

  const outBytes = await outDoc.save();
  const blob = new Blob([outBytes as BlobPart], { type: 'application/pdf' });
  return { blob, pageCount: totalPages, annotationCount: annotations.length, formFieldsUpdated };
}
