import { diffLines } from 'diff';
import { Document, HeadingLevel, Packer, Paragraph, TextRun } from 'docx';
import JSZip from 'jszip';
import mammoth from 'mammoth';
import PptxGenJS from 'pptxgenjs';
import type { OutputFileResult, ProcessingReport } from '../types/platform';
import { stripExt } from '../utils/fileUtils';
import { createPdfFromStructuredText, type PdfCreationOptions } from './pdfService';

const DEFAULT_PDF_OPTS: PdfCreationOptions = {
  pageSize: 'A4',
  orientation: 'portrait',
  marginPt: 44,
  imageFit: 'contain',
  backgroundColor: '#ffffff',
  addPageNumbers: true,
  documentTitle: '',
};

/**
 * Strips RTF control words into clean plain text paragraphs.
 */
export function rtfToPlainText(rtf: string): string {
  return rtf
    .replace(/\\par[d]?/g, '\n')
    .replace(/\\line/g, '\n')
    .replace(/\\tab/g, '\t')
    .replace(/\\'([0-9a-fA-F]{2})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/\\u(-?\d+)\??/g, (_, code) => String.fromCharCode(Number(code) < 0 ? Number(code) + 65536 : Number(code)))
    .replace(/\{\\\*?[^{}]*\}/g, '')
    .replace(/\\[a-zA-Z]+-?\d* ?/g, '')
    .replace(/[{}]/g, '')
    .replace(/\r\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function htmlToMarkdownBasic(html: string): string {
  const parser = new DOMParser();
  const doc = parser.parseFromString(html, 'text/html');
  const lines: string[] = [];

  function walk(node: Node): string {
    if (node.nodeType === Node.TEXT_NODE) {
      return node.textContent || '';
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return '';
    const el = node as HTMLElement;
    const tag = el.tagName.toLowerCase();
    const inner: string = Array.from(el.childNodes).map(walk).join('').trim();
    if (!inner && tag !== 'br') return '';
    switch (tag) {
      case 'h1':
        lines.push(`# ${inner}\n`);
        return '';
      case 'h2':
        lines.push(`## ${inner}\n`);
        return '';
      case 'h3':
        lines.push(`### ${inner}\n`);
        return '';
      case 'p':
        lines.push(`${inner}\n`);
        return '';
      case 'li':
        lines.push(`- ${inner}`);
        return '';
      case 'strong':
      case 'b':
        return `**${inner}**`;
      case 'em':
      case 'i':
        return `*${inner}*`;
      case 'tr': {
        const cells = Array.from(el.querySelectorAll('th,td')).map((c) => (c.textContent || '').trim());
        if (cells.length) lines.push(`| ${cells.join(' | ')} |`);
        return '';
      }
      case 'br':
        return '\n';
      default:
        return inner;
    }
  }

  Array.from(doc.body.childNodes).forEach((n) => {
    const out = walk(n);
    if (out && out.trim()) lines.push(out.trim());
  });
  return lines.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

export async function extractWordContent(file: File): Promise<{
  text: string;
  html: string;
  markdown: string;
  warnings: string[];
}> {
  const name = file.name.toLowerCase();
  if (name.endsWith('.docx')) {
    const ab = await file.arrayBuffer();
    const [htmlRes, textRes] = await Promise.all([
      mammoth.convertToHtml({ arrayBuffer: ab }),
      mammoth.extractRawText({ arrayBuffer: ab }),
    ]);
    const warnings = htmlRes.messages
      .filter((m) => m.type === 'warning')
      .map((m) => m.message)
      .slice(0, 5);
    return {
      text: textRes.value.trim(),
      html: htmlRes.value,
      markdown: htmlToMarkdownBasic(htmlRes.value),
      warnings,
    };
  }
  // Legacy .doc fallback: extract readable ASCII/UTF-8 text strings cleanly with explicit warning
  const rawBytes = new Uint8Array(await file.arrayBuffer());
  const decoder = new TextDecoder('utf-8', { fatal: false });
  const raw = decoder.decode(rawBytes);
  const cleaned = raw
    .replace(/[^\x20-\x7E\n\r\t]/g, ' ')
    .replace(/[ ]{3,}/g, '\n')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length > 3)
    .join('\n');
  return {
    text: cleaned,
    html: `<p>${cleaned.replace(/\n/g, '</p><p>')}</p>`,
    markdown: cleaned,
    warnings: [
      'Legacy binary .DOC format has limited browser layout parsing. For highest fidelity, save as .DOCX first.',
    ],
  };
}

export async function convertWordToPdf(
  file: File,
  pdfOptions: Partial<PdfCreationOptions> = {}
): Promise<ProcessingReport> {
  const { text, warnings } = await extractWordContent(file);
  if (!text) throw new Error(`No readable text could be extracted from ${file.name}.`);
  const paragraphs = text.split(/\r?\n/);
  const out = await createPdfFromStructuredText(
    stripExt(file.name),
    paragraphs,
    { ...DEFAULT_PDF_OPTS, ...pdfOptions, documentTitle: pdfOptions.documentTitle || stripExt(file.name) },
    `${stripExt(file.name)}.pdf`
  );
  warnings.push(
    'Word text and paragraph flow were converted to PDF. Complex custom styles, embedded macros, or floating drawings may simplify.'
  );
  return {
    outputs: [out],
    warnings,
    stats: [
      { label: 'Word Count', value: String(text.split(/\s+/).filter(Boolean).length) },
      { label: 'Characters', value: String(text.length) },
    ],
  };
}

export async function buildDocxFromText(text: string, filename: string, title?: string): Promise<OutputFileResult> {
  const paragraphs: Paragraph[] = [];
  if (title) {
    paragraphs.push(new Paragraph({ text: title, heading: HeadingLevel.HEADING_1, spacing: { after: 200 } }));
  }
  for (const line of text.split(/\r?\n/)) {
    if (line.startsWith('# ')) {
      paragraphs.push(new Paragraph({ text: line.slice(2), heading: HeadingLevel.HEADING_1 }));
    } else if (line.startsWith('## ')) {
      paragraphs.push(new Paragraph({ text: line.slice(3), heading: HeadingLevel.HEADING_2 }));
    } else {
      paragraphs.push(new Paragraph({ children: [new TextRun(line)], spacing: { after: 100 } }));
    }
  }
  const doc = new Document({ sections: [{ children: paragraphs }] });
  const blob = await Packer.toBlob(doc);
  return {
    id: `${stripExt(filename)}_docx`,
    name: filename.endsWith('.docx') ? filename : `${stripExt(filename)}.docx`,
    blob,
    mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    size: blob.size,
    previewText: text.slice(0, 5000),
  };
}

export async function convertSourceToDocx(file: File): Promise<ProcessingReport> {
  const ext = file.name.split('.').pop()?.toLowerCase() || '';
  const raw = await file.text();
  let plain = raw;
  if (ext === 'rtf') {
    plain = rtfToPlainText(raw);
  } else if (ext === 'html' || ext === 'htm') {
    plain = htmlToMarkdownBasic(raw);
  }
  if (!plain.trim()) throw new Error('Source file contains no convertible text.');
  const out = await buildDocxFromText(plain, `${stripExt(file.name)}.docx`, stripExt(file.name));
  return {
    outputs: [out],
    stats: [{ label: 'Words Converted', value: String(plain.split(/\s+/).filter(Boolean).length) }],
  };
}

export async function extractMediaFromOfficeFile(
  file: File,
  mediaPrefix: 'word/media/' | 'ppt/media/'
): Promise<ProcessingReport> {
  const zip = await JSZip.loadAsync(await file.arrayBuffer());
  const outputs: OutputFileResult[] = [];
  const entries = Object.values(zip.files).filter(
    (entry) => !entry.dir && entry.name.startsWith(mediaPrefix)
  );
  if (entries.length === 0) {
    throw new Error(`No embedded images were found inside ${file.name}.`);
  }
  for (const entry of entries) {
    const filename = entry.name.split('/').pop() || 'image.png';
    const ext = filename.split('.').pop()?.toLowerCase() || 'png';
    const mime =
      ext === 'jpg' || ext === 'jpeg'
        ? 'image/jpeg'
        : ext === 'webp'
        ? 'image/webp'
        : ext === 'gif'
        ? 'image/gif'
        : ext === 'svg'
        ? 'image/svg+xml'
        : 'image/png';
    const rawBlob = await entry.async('blob');
    const blob = new Blob([rawBlob], { type: mime });
    outputs.push({
      id: entry.name,
      name: filename,
      blob,
      mimeType: mime,
      size: blob.size,
      previewUrl: URL.createObjectURL(blob),
    });
  }
  return {
    outputs,
    stats: [{ label: 'Extracted Media Files', value: String(outputs.length) }],
  };
}

export async function compareWordDocuments(fileA: File, fileB: File) {
  const [a, b] = await Promise.all([extractWordContent(fileA), extractWordContent(fileB)]);
  const diff = diffLines(a.text, b.text);
  return {
    wordsA: a.text.split(/\s+/).filter(Boolean).length,
    wordsB: b.text.split(/\s+/).filter(Boolean).length,
    diff,
  };
}

export async function mergeWordDocuments(files: File[]): Promise<ProcessingReport> {
  if (files.length < 2) throw new Error('Upload at least 2 DOCX files to merge.');
  const blocks: string[] = [];
  for (const f of files) {
    const { text } = await extractWordContent(f);
    blocks.push(`# ${stripExt(f.name)}\n\n${text}`);
  }
  const combined = blocks.join('\n\n');
  const out = await buildDocxFromText(combined, 'merged_documents.docx');
  return {
    outputs: [out],
    warnings: ['Merged document text and headings from all uploaded DOCX files. Complex custom templates may normalize to clean Word paragraphs.'],
    stats: [{ label: 'Documents Merged', value: String(files.length) }],
  };
}

export async function splitWordDocument(file: File, paragraphsPerFile = 15): Promise<ProcessingReport> {
  const { text } = await extractWordContent(file);
  const paras = text.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (paras.length === 0) throw new Error('No paragraphs found to split.');
  const step = Math.max(1, paragraphsPerFile);
  const outputs: OutputFileResult[] = [];
  const base = stripExt(file.name);
  let part = 1;
  for (let i = 0; i < paras.length; i += step) {
    const chunk = paras.slice(i, i + step).join('\n\n');
    const out = await buildDocxFromText(chunk, `${base}_part_${part}.docx`, `${base} — Part ${part}`);
    outputs.push(out);
    part += 1;
  }
  return {
    outputs,
    stats: [
      { label: 'Total Paragraphs', value: String(paras.length) },
      { label: 'Split DOCX Files', value: String(outputs.length) },
    ],
  };
}

export async function removeDuplicateParagraphsWord(file: File): Promise<ProcessingReport> {
  const { text } = await extractWordContent(file);
  const paras = text.split(/\r?\n/);
  const seen = new Set<string>();
  const kept: string[] = [];
  let removed = 0;
  for (const p of paras) {
    const norm = p.trim();
    if (!norm) continue;
    if (seen.has(norm.toLowerCase())) {
      removed += 1;
    } else {
      seen.add(norm.toLowerCase());
      kept.push(norm);
    }
  }
  const out = await buildDocxFromText(kept.join('\n\n'), `${stripExt(file.name)}_deduped.docx`);
  return {
    outputs: [out],
    stats: [
      { label: 'Unique Paragraphs Kept', value: String(kept.length) },
      { label: 'Duplicates Removed', value: String(removed) },
    ],
  };
}

// ==================== POWERPOINT SERVICES ====================

export interface ParsedPptxSlide {
  slideNumber: number;
  title: string;
  bodyLines: string[];
}

export async function parsePptxSlides(file: File): Promise<ParsedPptxSlide[]> {
  const zip = await JSZip.loadAsync(await file.arrayBuffer());
  const slideFiles = Object.keys(zip.files)
    .filter((k) => /^ppt\/slides\/slide\d+\.xml$/i.test(k))
    .sort((a, b) => {
      const na = parseInt(a.match(/slide(\d+)\.xml/i)?.[1] || '0', 10);
      const nb = parseInt(b.match(/slide(\d+)\.xml/i)?.[1] || '0', 10);
      return na - nb;
    });

  if (slideFiles.length === 0) {
    throw new Error('No slides found. Please upload a valid .PPTX presentation file.');
  }

  const parser = new DOMParser();
  const slides: ParsedPptxSlide[] = [];

  for (let i = 0; i < slideFiles.length; i++) {
    const xmlStr = await zip.files[slideFiles[i]].async('string');
    const xmlDoc = parser.parseFromString(xmlStr, 'application/xml');
    const paragraphs = Array.from(xmlDoc.getElementsByTagName('a:p'));
    const lines: string[] = [];
    for (const p of paragraphs) {
      const runs = Array.from(p.getElementsByTagName('a:t')).map((t) => t.textContent || '');
      const line = runs.join('').trim();
      if (line) lines.push(line);
    }
    slides.push({
      slideNumber: i + 1,
      title: lines[0] || `Slide ${i + 1}`,
      bodyLines: lines.slice(1),
    });
  }
  return slides;
}

function renderSlideToCanvas(slide: ParsedPptxSlide, totalSlides: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = 1280;
  canvas.height = 720;
  const ctx = canvas.getContext('2d')!;

  // Clean executive presentation theme
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, 1280, 720);
  ctx.fillStyle = '#0F172A';
  ctx.fillRect(0, 0, 1280, 12);
  ctx.fillStyle = '#1D4ED8';
  ctx.fillRect(0, 12, 320, 6);

  ctx.fillStyle = '#0F172A';
  ctx.font = '700 40px "Plus Jakarta Sans", sans-serif';
  ctx.fillText(slide.title.slice(0, 56), 72, 118);

  ctx.strokeStyle = '#E2E8F0';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(72, 146);
  ctx.lineTo(1208, 146);
  ctx.stroke();

  ctx.fillStyle = '#334155';
  ctx.font = '400 24px "DM Sans", sans-serif';
  let y = 204;
  for (const line of slide.bodyLines) {
    const words = line.split(/\s+/);
    let current = '• ';
    for (const w of words) {
      const test = `${current}${w} `;
      if (ctx.measureText(test).width > 1110) {
        if (y < 640) ctx.fillText(current, 72, y);
        y += 36;
        current = `   ${w} `;
      } else {
        current = test;
      }
    }
    if (current.trim() && y < 640) {
      ctx.fillText(current, 72, y);
      y += 44;
    }
  }

  ctx.fillStyle = '#64748B';
  ctx.font = '500 18px "JetBrains Mono", monospace';
  ctx.fillText(`Slide ${slide.slideNumber} / ${totalSlides}`, 1080, 682);

  return canvas;
}

export async function convertPptxToImages(
  file: File,
  format: 'png' | 'jpg' = 'png'
): Promise<ProcessingReport> {
  const slides = await parsePptxSlides(file);
  const base = stripExt(file.name);
  const mime = format === 'jpg' ? 'image/jpeg' : 'image/png';
  const outputs: OutputFileResult[] = [];

  for (const s of slides) {
    const canvas = renderSlideToCanvas(s, slides.length);
    const blob = await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Slide render failed'))), mime, 0.92)
    );
    outputs.push({
      id: `${base}_slide_${s.slideNumber}`,
      name: `${base}_slide_${s.slideNumber}.${format}`,
      blob,
      mimeType: mime,
      size: blob.size,
      previewUrl: URL.createObjectURL(blob),
      meta: { Slide: s.slideNumber, Resolution: '1280 × 720' },
    });
  }

  return {
    outputs,
    warnings: [
      'Slide text and structure were rendered into clean 16:9 visual cards. Custom PowerPoint themes, animations, or SmartArt vectors are simplified in browser rendering.',
    ],
    stats: [{ label: 'Slides Exported', value: String(slides.length) }],
  };
}

export async function convertPptxToPdf(file: File): Promise<ProcessingReport> {
  const slides = await parsePptxSlides(file);
  const paras: string[] = [];
  for (const s of slides) {
    paras.push(`# Slide ${s.slideNumber}: ${s.title}`);
    for (const line of s.bodyLines) paras.push(`- ${line}`);
    paras.push('');
  }
  const out = await createPdfFromStructuredText(
    stripExt(file.name),
    paras,
    { ...DEFAULT_PDF_OPTS, orientation: 'landscape', documentTitle: stripExt(file.name) },
    `${stripExt(file.name)}.pdf`
  );
  return {
    outputs: [out],
    warnings: ['Converted slide titles and bullet content into a landscape PDF handout.'],
    stats: [{ label: 'Slides Converted', value: String(slides.length) }],
  };
}

export async function createPptxFromImages(files: File[], deckTitle = 'Presentation'): Promise<ProcessingReport> {
  if (files.length === 0) throw new Error('Upload at least one image to create a presentation.');
  const pptx = new PptxGenJS();
  pptx.layout = 'LAYOUT_WIDE';
  pptx.title = deckTitle;

  for (const f of files) {
    const dataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(new Error(`Failed to read ${f.name}`));
      reader.readAsDataURL(f);
    });
    const slide = pptx.addSlide();
    slide.addImage({
      data: dataUrl,
      x: 0.4,
      y: 0.4,
      w: 12.53,
      h: 6.7,
      sizing: { type: 'contain', w: 12.53, h: 6.7 },
    });
  }

  const blob = (await pptx.write({ outputType: 'blob' })) as Blob;
  return {
    outputs: [
      {
        id: 'images_pptx',
        name: `${stripExt(deckTitle || 'presentation')}.pptx`,
        blob,
        mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
        size: blob.size,
      },
    ],
    stats: [{ label: 'Slides Created', value: String(files.length) }],
  };
}

export async function mergePptxFiles(files: File[]): Promise<ProcessingReport> {
  if (files.length < 2) throw new Error('Upload at least 2 PPTX files to merge.');
  const pptx = new PptxGenJS();
  pptx.layout = 'LAYOUT_WIDE';
  let totalSlides = 0;

  for (const f of files) {
    const slides = await parsePptxSlides(f);
    for (const s of slides) {
      const slide = pptx.addSlide();
      slide.addText(s.title, { x: 0.6, y: 0.5, w: 12.1, h: 0.8, fontSize: 28, bold: true, color: '0F172A' });
      if (s.bodyLines.length > 0) {
        slide.addText(s.bodyLines.map((b) => ({ text: `${b}\n`, options: { bullet: true } })), {
          x: 0.6,
          y: 1.5,
          w: 12.1,
          h: 5.4,
          fontSize: 16,
          color: '334155',
          valign: 'top',
        });
      }
      totalSlides += 1;
    }
  }
  const blob = (await pptx.write({ outputType: 'blob' })) as Blob;
  return {
    outputs: [
      {
        id: 'merged_pptx',
        name: 'merged_presentation.pptx',
        blob,
        mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
        size: blob.size,
      },
    ],
    warnings: ['Merged text and slide order across all uploaded PPTX decks into a clean unified deck.'],
    stats: [{ label: 'Merged Slides', value: String(totalSlides) }],
  };
}

export async function splitPptxFile(file: File, slidesPerDeck = 3): Promise<ProcessingReport> {
  const slides = await parsePptxSlides(file);
  const step = Math.max(1, slidesPerDeck);
  const base = stripExt(file.name);
  const outputs: OutputFileResult[] = [];
  let part = 1;

  for (let i = 0; i < slides.length; i += step) {
    const slice = slides.slice(i, i + step);
    const pptx = new PptxGenJS();
    pptx.layout = 'LAYOUT_WIDE';
    for (const s of slice) {
      const slide = pptx.addSlide();
      slide.addText(s.title, { x: 0.6, y: 0.5, w: 12.1, h: 0.8, fontSize: 28, bold: true, color: '0F172A' });
      if (s.bodyLines.length > 0) {
        slide.addText(s.bodyLines.map((b) => ({ text: `${b}\n`, options: { bullet: true } })), {
          x: 0.6,
          y: 1.5,
          w: 12.1,
          h: 5.4,
          fontSize: 16,
          color: '334155',
          valign: 'top',
        });
      }
    }
    const blob = (await pptx.write({ outputType: 'blob' })) as Blob;
    outputs.push({
      id: `${base}_part_${part}`,
      name: `${base}_part_${part}.pptx`,
      blob,
      mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
      size: blob.size,
    });
    part += 1;
  }

  return {
    outputs,
    stats: [
      { label: 'Original Slides', value: String(slides.length) },
      { label: 'Output Decks', value: String(outputs.length) },
    ],
  };
}
