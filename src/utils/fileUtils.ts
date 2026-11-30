import JSZip from 'jszip';
import type { OutputFileResult } from '../types/platform';

export function formatBytes(bytes: number, decimals = 2): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const k = 1024;
  const dm = Math.max(0, decimals);
  const sizes = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return `${parseFloat((bytes / Math.pow(k, i)).toFixed(dm))} ${sizes[i]}`;
}

export const formatFileSize = formatBytes;

export function stripExt(filename: string): string {
  const idx = filename.lastIndexOf('.');
  return idx > 0 ? filename.slice(0, idx) : filename;
}

export function getExt(filename: string): string {
  const idx = filename.lastIndexOf('.');
  return idx > 0 ? filename.slice(idx + 1).toLowerCase() : '';
}

export function downloadBlob(blob: Blob, filename: string): void {
  if (!blob || blob.size === 0) {
    throw new Error('Cannot download an empty output file.');
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

export async function downloadAllAsZip(
  files: OutputFileResult[],
  zipName = 'documaster_outputs.zip'
): Promise<void> {
  const zip = new JSZip();
  const usedNames = new Map<string, number>();
  for (const f of files) {
    let name = f.name;
    const count = usedNames.get(name) ?? 0;
    if (count > 0) {
      const ext = getExt(name);
      const base = stripExt(name);
      name = ext ? `${base}_${count}.${ext}` : `${base}_${count}`;
    }
    usedNames.set(f.name, count + 1);
    zip.file(name, f.blob);
  }
  const zipBlob = await zip.generateAsync({ type: 'blob', compression: 'DEFLATE' });
  downloadBlob(zipBlob, zipName);
}

/**
 * Parses human page range strings like "1-3, 5, 7-9" into sorted 1-based page numbers.
 */
export function parsePageRange(input: string, maxPages: number): number[] {
  const trimmed = input.trim().toLowerCase();
  if (!trimmed || trimmed === 'all') {
    return Array.from({ length: maxPages }, (_, i) => i + 1);
  }
  const result = new Set<number>();
  const parts = trimmed.split(',').map((s) => s.trim()).filter(Boolean);
  for (const part of parts) {
    if (part.includes('-')) {
      const [startStr, endStr] = part.split('-').map((s) => s.trim());
      const start = Number(startStr);
      const end = endStr === '' ? maxPages : Number(endStr);
      if (!Number.isInteger(start) || !Number.isInteger(end) || start < 1 || end < start || start > maxPages) {
        throw new Error(`Invalid page range "${part}". Valid pages are 1 to ${maxPages}.`);
      }
      for (let p = start; p <= Math.min(end, maxPages); p++) {
        result.add(p);
      }
    } else {
      const num = Number(part);
      if (!Number.isInteger(num) || num < 1 || num > maxPages) {
        throw new Error(`Invalid page number "${part}". Valid pages are 1 to ${maxPages}.`);
      }
      result.add(num);
    }
  }
  const pages = Array.from(result).sort((a, b) => a - b);
  if (pages.length === 0) {
    throw new Error('No valid pages selected.');
  }
  return pages;
}

/**
 * Inspects file magic bytes for accurate format identification regardless of file extension.
 */
export async function detectMagicFileType(file: File): Promise<{
  detectedType: string;
  mimeGuess: string;
  magicHex: string;
  extensionMatches: boolean;
}> {
  const slice = await file.slice(0, 16).arrayBuffer();
  const bytes = new Uint8Array(slice);
  const hex = Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0').toUpperCase())
    .join(' ');
  const ascii = Array.from(bytes)
    .map((b) => (b >= 32 && b <= 126 ? String.fromCharCode(b) : '.'))
    .join('');

  let detectedType = 'Unknown / Plain Data';
  let mimeGuess = file.type || 'application/octet-stream';
  let expectedExts: string[] = [];

  if (ascii.startsWith('%PDF-')) {
    detectedType = 'PDF Document';
    mimeGuess = 'application/pdf';
    expectedExts = ['pdf'];
  } else if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
    detectedType = 'PNG Image';
    mimeGuess = 'image/png';
    expectedExts = ['png'];
  } else if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    detectedType = 'JPEG Image';
    mimeGuess = 'image/jpeg';
    expectedExts = ['jpg', 'jpeg'];
  } else if (ascii.startsWith('RIFF') && ascii.slice(8, 12) === 'WEBP') {
    detectedType = 'WebP Image';
    mimeGuess = 'image/webp';
    expectedExts = ['webp'];
  } else if (ascii.startsWith('GIF87a') || ascii.startsWith('GIF89a')) {
    detectedType = 'GIF Image';
    mimeGuess = 'image/gif';
    expectedExts = ['gif'];
  } else if (bytes[0] === 0x42 && bytes[1] === 0x4d) {
    detectedType = 'BMP Bitmap Image';
    mimeGuess = 'image/bmp';
    expectedExts = ['bmp'];
  } else if (
    (bytes[0] === 0x49 && bytes[1] === 0x49 && bytes[2] === 0x2a && bytes[3] === 0x00) ||
    (bytes[0] === 0x4d && bytes[1] === 0x4d && bytes[2] === 0x00 && bytes[3] === 0x2a)
  ) {
    detectedType = 'TIFF Image';
    mimeGuess = 'image/tiff';
    expectedExts = ['tif', 'tiff'];
  } else if (bytes[0] === 0x50 && bytes[1] === 0x4b && (bytes[2] === 0x03 || bytes[2] === 0x05)) {
    const ext = getExt(file.name);
    if (ext === 'docx') {
      detectedType = 'Word Document (OOXML / ZIP)';
      mimeGuess = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
    } else if (ext === 'xlsx') {
      detectedType = 'Excel Workbook (OOXML / ZIP)';
      mimeGuess = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
    } else if (ext === 'pptx') {
      detectedType = 'PowerPoint Presentation (OOXML / ZIP)';
      mimeGuess = 'application/vnd.openxmlformats-officedocument.presentationml.presentation';
    } else {
      detectedType = 'ZIP Archive';
      mimeGuess = 'application/zip';
    }
    expectedExts = ['zip', 'docx', 'xlsx', 'pptx', 'odt', 'epub'];
  } else if (bytes[0] === 0xd0 && bytes[1] === 0xcf && bytes[2] === 0x11 && bytes[3] === 0xe0) {
    detectedType = 'Legacy Microsoft Office Compound Document (DOC/XLS/PPT)';
    mimeGuess = 'application/msword';
    expectedExts = ['doc', 'xls', 'ppt'];
  } else if (ascii.startsWith('{\\rtf')) {
    detectedType = 'Rich Text Format (RTF)';
    mimeGuess = 'application/rtf';
    expectedExts = ['rtf'];
  } else if (ascii.includes('<svg') || ascii.startsWith('<?xml')) {
    detectedType = ascii.includes('<svg') ? 'SVG Vector Image' : 'XML Document';
    mimeGuess = ascii.includes('<svg') ? 'image/svg+xml' : 'application/xml';
    expectedExts = ['svg', 'xml', 'html'];
  } else if (bytes[4] === 0x66 && bytes[5] === 0x74 && bytes[6] === 0x79 && bytes[7] === 0x70) {
    const brand = ascii.slice(8, 12);
    if (brand.includes('avif')) {
      detectedType = 'AVIF Image';
      mimeGuess = 'image/avif';
      expectedExts = ['avif'];
    } else if (brand.includes('heic') || brand.includes('mif1')) {
      detectedType = 'HEIC/HEIF Image';
      mimeGuess = 'image/heic';
      expectedExts = ['heic', 'heif'];
    } else {
      detectedType = `ISO Base Media (${brand})`;
      expectedExts = ['mp4', 'm4a', 'heic', 'avif'];
    }
  } else {
    const ext = getExt(file.name);
    if (['txt', 'csv', 'json', 'md', 'html', 'css', 'js', 'ts'].includes(ext)) {
      detectedType = `Plain Text / ${ext.toUpperCase()}`;
      mimeGuess = 'text/plain';
      expectedExts = [ext];
    }
  }

  const ext = getExt(file.name);
  const extensionMatches = expectedExts.length === 0 ? true : expectedExts.includes(ext);

  return { detectedType, mimeGuess, magicHex: hex, extensionMatches };
}

export async function reportTelemetry(
  payload: {
    toolId: string;
    toolName?: string;
    fileName?: string;
    success: boolean;
    durationMs: number;
    errorMessage?: string;
  },
  authToken?: string | null
): Promise<void> {
  try {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (authToken) headers.Authorization = `Bearer ${authToken}`;
    await fetch('/api/telemetry/event', {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
    });
  } catch {
    // Non-blocking telemetry
  }
}
