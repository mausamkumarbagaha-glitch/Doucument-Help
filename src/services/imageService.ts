import type { OutputFileResult, ProcessingReport } from '../types/platform';
import { stripExt } from '../utils/fileUtils';

/**
 * Encodes an HTMLCanvasElement into a true uncompressed 24-bit BMP Blob.
 */
export function encodeCanvasToBmp(canvas: HTMLCanvasElement): Blob {
  const width = canvas.width;
  const height = canvas.height;
  const ctx = canvas.getContext('2d')!;
  const imgData = ctx.getImageData(0, 0, width, height).data;

  const rowSize = Math.floor((24 * width + 31) / 32) * 4;
  const pixelArraySize = rowSize * height;
  const fileSize = 54 + pixelArraySize;
  const buffer = new ArrayBuffer(fileSize);
  const view = new DataView(buffer);

  // BITMAPFILEHEADER
  view.setUint8(0, 0x42); // B
  view.setUint8(1, 0x4d); // M
  view.setUint32(2, fileSize, true);
  view.setUint32(10, 54, true);

  // BITMAPINFOHEADER
  view.setUint32(14, 40, true);
  view.setInt32(18, width, true);
  view.setInt32(22, height, true);
  view.setUint16(26, 1, true);
  view.setUint16(28, 24, true);
  view.setUint32(34, pixelArraySize, true);
  view.setInt32(38, 2835, true);
  view.setInt32(42, 2835, true);

  const bytes = new Uint8Array(buffer);
  for (let y = 0; y < height; y++) {
    const srcY = height - 1 - y;
    const rowOffset = 54 + y * rowSize;
    for (let x = 0; x < width; x++) {
      const idx = (srcY * width + x) * 4;
      const dst = rowOffset + x * 3;
      bytes[dst] = imgData[idx + 2]; // B
      bytes[dst + 1] = imgData[idx + 1]; // G
      bytes[dst + 2] = imgData[idx]; // R
    }
  }
  return new Blob([buffer], { type: 'image/bmp' });
}

export async function loadImageElement(file: File): Promise<HTMLImageElement> {
  const name = file.name.toLowerCase();
  // Formats browsers may not decode natively -> decode via Sharp server proxy to PNG first
  if (name.endsWith('.tif') || name.endsWith('.tiff') || name.endsWith('.heic') || name.endsWith('.heif')) {
    const fd = new FormData();
    fd.append('file', file);
    fd.append('format', 'png');
    const resp = await fetch('/api/image/process', { method: 'POST', body: fd });
    if (!resp.ok) throw new Error(`Unable to decode ${file.name}.`);
    const blob = await resp.blob();
    return loadImageFromBlob(blob);
  }
  return loadImageFromBlob(file);
}

export async function loadImageFromBlob(blob: Blob): Promise<HTMLImageElement> {
  const url = URL.createObjectURL(blob);
  try {
    return await new Promise<HTMLImageElement>((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error('Failed to decode image file.'));
      img.src = url;
    });
  } finally {
    // Keep URL slightly alive? No, once onload fires img holds bitmap; revoke safely after microtask
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}

export type ImageTargetFormat = 'jpg' | 'png' | 'webp' | 'bmp' | 'tiff' | 'avif' | 'gif';

export async function convertBatchImages(
  files: File[],
  options: {
    format: ImageTargetFormat;
    quality: number; // 0.1 - 1.0
    width?: number;
    height?: number;
    backgroundColor?: string;
    dpi?: number;
  },
  onProgress?: (pct: number) => void
): Promise<ProcessingReport> {
  const outputs: OutputFileResult[] = [];
  const warnings: string[] = [];
  const needsServer =
    options.format === 'tiff' ||
    options.format === 'avif' ||
    options.format === 'gif' ||
    Boolean(options.dpi);

  for (let i = 0; i < files.length; i++) {
    const file = files[i];
    const baseName = stripExt(file.name);
    const ext = options.format;
    const isServerSource = /\.(tif|tiff|heic|heif|avif)$/i.test(file.name);

    if ((needsServer || isServerSource) && options.format !== 'bmp') {
      const fd = new FormData();
      fd.append('file', file);
      fd.append('format', options.format === 'jpg' ? 'jpeg' : options.format);
      fd.append('quality', String(Math.round(options.quality * 100)));
      if (options.width) fd.append('width', String(options.width));
      if (options.height) fd.append('height', String(options.height));
      if (options.backgroundColor) fd.append('backgroundColor', options.backgroundColor);
      if (options.dpi) fd.append('dpi', String(options.dpi));

      const resp = await fetch('/api/image/process', { method: 'POST', body: fd });
      if (!resp.ok) {
        const err = await resp.json().catch(() => ({ error: `Failed to convert ${file.name}` }));
        throw new Error(err.error || `Failed to convert ${file.name}`);
      }
      const blob = await resp.blob();
      const previewUrl = options.format === 'tiff' ? undefined : URL.createObjectURL(blob);
      outputs.push({
        id: `${baseName}_${i}`,
        name: `${baseName}.${ext}`,
        blob,
        mimeType: blob.type || `image/${ext}`,
        size: blob.size,
        previewUrl,
        meta: {
          Original: `${Math.round(file.size / 1024)} KB`,
          Output: `${Math.round(blob.size / 1024)} KB`,
        },
      });
    } else {
      const img = await loadImageElement(file);
      const targetW = options.width || img.naturalWidth;
      const targetH = options.height || Math.round((targetW / img.naturalWidth) * img.naturalHeight);
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, targetW);
      canvas.height = Math.max(1, targetH);
      const ctx = canvas.getContext('2d')!;

      if (options.format === 'jpg' || options.format === 'bmp' || options.backgroundColor) {
        ctx.fillStyle = options.backgroundColor || '#FFFFFF';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
      }
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

      let blob: Blob;
      let mime = 'image/png';
      if (options.format === 'bmp') {
        blob = encodeCanvasToBmp(canvas);
        mime = 'image/bmp';
      } else {
        mime =
          options.format === 'jpg'
            ? 'image/jpeg'
            : options.format === 'webp'
            ? 'image/webp'
            : 'image/png';
        blob = await new Promise<Blob>((resolve, reject) =>
          canvas.toBlob(
            (b) => (b ? resolve(b) : reject(new Error(`Failed to encode ${file.name}`))),
            mime,
            options.quality
          )
        );
      }

      outputs.push({
        id: `${baseName}_${i}`,
        name: `${baseName}.${ext}`,
        blob,
        mimeType: mime,
        size: blob.size,
        previewUrl: URL.createObjectURL(blob),
        meta: { Dimensions: `${canvas.width} × ${canvas.height}px` },
      });
    }
    onProgress?.(Math.round(((i + 1) / files.length) * 100));
  }

  return {
    outputs,
    warnings,
    stats: [
      { label: 'Converted Files', value: String(outputs.length) },
      { label: 'Target Format', value: options.format.toUpperCase() },
    ],
  };
}

export interface ImageEditState {
  width: number;
  height: number;
  rotate: number;
  flipH: boolean;
  flipV: boolean;
  brightness: number; // 0..200
  contrast: number; // 0..200
  saturation: number; // 0..200
  blur: number; // 0..20
  sharpen: boolean;
  grayscale: boolean;
  filterPreset: 'none' | 'sepia' | 'warm' | 'cool' | 'vintage' | 'enhance';
  cropX: number; // 0..100 %
  cropY: number; // 0..100 %
  cropW: number; // 10..100 %
  cropH: number; // 10..100 %
  borderWidth: number;
  borderColor: string;
  cornerRadius: number;
  overlayText: string;
  overlayTextColor: string;
  overlayTextSize: number;
  watermarkText: string;
  removeBgMode: 'none' | 'white' | 'dark';
  removeBgTolerance: number;
  bgColor: string;
  outputFormat: 'png' | 'jpg' | 'webp';
  quality: number;
}

export function renderEditedImageToCanvas(
  img: HTMLImageElement,
  canvas: HTMLCanvasElement,
  state: ImageEditState
): void {
  const sx = Math.round((state.cropX / 100) * img.naturalWidth);
  const sy = Math.round((state.cropY / 100) * img.naturalHeight);
  const sw = Math.max(10, Math.round((state.cropW / 100) * img.naturalWidth));
  const sh = Math.max(10, Math.round((state.cropH / 100) * img.naturalHeight));

  const targetW = Math.max(16, state.width || sw);
  const targetH = Math.max(16, state.height || sh);
  const rad = (state.rotate * Math.PI) / 180;
  const sin = Math.abs(Math.sin(rad));
  const cos = Math.abs(Math.cos(rad));
  const outW = Math.round(targetW * cos + targetH * sin) + state.borderWidth * 2;
  const outH = Math.round(targetW * sin + targetH * cos) + state.borderWidth * 2;

  canvas.width = outW;
  canvas.height = outH;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, outW, outH);

  // Optional rounded corners clipping
  if (state.cornerRadius > 0) {
    const r = Math.min(state.cornerRadius, outW / 2, outH / 2);
    ctx.beginPath();
    ctx.moveTo(r, 0);
    ctx.arcTo(outW, 0, outW, outH, r);
    ctx.arcTo(outW, outH, 0, outH, r);
    ctx.arcTo(0, outH, 0, 0, r);
    ctx.arcTo(0, 0, outW, 0, r);
    ctx.closePath();
    ctx.clip();
  }

  if (state.bgColor && state.bgColor !== 'transparent') {
    ctx.fillStyle = state.bgColor;
    ctx.fillRect(0, 0, outW, outH);
  }

  // Build CSS filter chain
  const filters: string[] = [
    `brightness(${state.filterPreset === 'enhance' ? Math.round(state.brightness * 1.06) : state.brightness}%)`,
    `contrast(${state.filterPreset === 'enhance' ? Math.round(state.contrast * 1.15) : state.contrast}%)`,
    `saturate(${state.filterPreset === 'enhance' ? Math.round(state.saturation * 1.15) : state.saturation}%)`,
  ];
  if (state.grayscale) filters.push('grayscale(100%)');
  if (state.blur > 0) filters.push(`blur(${state.blur}px)`);
  if (state.filterPreset === 'sepia') filters.push('sepia(80%)');
  if (state.filterPreset === 'warm') filters.push('sepia(25%) saturate(130%)');
  if (state.filterPreset === 'cool') filters.push('hue-rotate(180deg) saturate(85%) hue-rotate(180deg)');
  if (state.filterPreset === 'vintage') filters.push('sepia(40%) contrast(90%) brightness(105%)');

  ctx.save();
  ctx.filter = filters.join(' ');
  ctx.translate(outW / 2, outH / 2);
  ctx.rotate(rad);
  ctx.scale(state.flipH ? -1 : 1, state.flipV ? -1 : 1);
  ctx.drawImage(img, sx, sy, sw, sh, -targetW / 2, -targetH / 2, targetW, targetH);
  ctx.restore();

  // Optional chroma-key solid background removal (white or dark backdrop)
  if (state.removeBgMode !== 'none') {
    const frame = ctx.getImageData(0, 0, outW, outH);
    const d = frame.data;
    const tol = state.removeBgTolerance;
    for (let i = 0; i < d.length; i += 4) {
      const r = d[i];
      const g = d[i + 1];
      const b = d[i + 2];
      if (state.removeBgMode === 'white' && r > 255 - tol && g > 255 - tol && b > 255 - tol) {
        d[i + 3] = 0;
      } else if (state.removeBgMode === 'dark' && r < tol && g < tol && b < tol) {
        d[i + 3] = 0;
      }
    }
    ctx.putImageData(frame, 0, 0);
  }

  // Optional 3x3 unsharp mask sharpen
  if (state.sharpen) {
    const src = ctx.getImageData(0, 0, outW, outH);
    const dst = ctx.createImageData(outW, outH);
    const s = src.data;
    const d = dst.data;
    const kernel = [0, -1, 0, -1, 5, -1, 0, -1, 0];
    for (let y = 1; y < outH - 1; y++) {
      for (let x = 1; x < outW - 1; x++) {
        let r = 0, g = 0, b = 0;
        let ki = 0;
        for (let ky = -1; ky <= 1; ky++) {
          for (let kx = -1; kx <= 1; kx++) {
            const idx = ((y + ky) * outW + (x + kx)) * 4;
            const k = kernel[ki++];
            r += s[idx] * k;
            g += s[idx + 1] * k;
            b += s[idx + 2] * k;
          }
        }
        const o = (y * outW + x) * 4;
        d[o] = Math.min(255, Math.max(0, r));
        d[o + 1] = Math.min(255, Math.max(0, g));
        d[o + 2] = Math.min(255, Math.max(0, b));
        d[o + 3] = s[o + 3];
      }
    }
    ctx.putImageData(dst, 0, 0);
  }

  // Optional border
  if (state.borderWidth > 0) {
    ctx.strokeStyle = state.borderColor;
    ctx.lineWidth = state.borderWidth * 2;
    ctx.strokeRect(0, 0, outW, outH);
  }

  // Optional text caption
  if (state.overlayText.trim()) {
    ctx.font = `700 ${state.overlayTextSize}px "Plus Jakarta Sans", sans-serif`;
    ctx.fillStyle = state.overlayTextColor;
    ctx.textAlign = 'center';
    ctx.shadowColor = 'rgba(0,0,0,0.45)';
    ctx.shadowBlur = 6;
    ctx.fillText(state.overlayText.trim(), outW / 2, outH - Math.max(28, state.borderWidth + 24));
    ctx.shadowBlur = 0;
  }

  // Optional diagonal watermark
  if (state.watermarkText.trim()) {
    ctx.save();
    ctx.translate(outW / 2, outH / 2);
    ctx.rotate(-Math.PI / 6);
    ctx.font = `700 ${Math.max(20, Math.round(outW / 18))}px "Plus Jakarta Sans", sans-serif`;
    ctx.fillStyle = 'rgba(255, 255, 255, 0.38)';
    ctx.textAlign = 'center';
    ctx.fillText(state.watermarkText.trim(), 0, 0);
    ctx.restore();
  }
}

export async function createCollageImage(
  files: File[],
  options: {
    layout: 'grid' | 'horizontal' | 'vertical';
    columns: number;
    gap: number;
    bgColor: string;
    cellSize: number;
  }
): Promise<OutputFileResult> {
  if (files.length < 2) throw new Error('Upload at least 2 images to create a collage.');
  const imgs = await Promise.all(files.map(loadImageElement));
  const { layout, columns, gap, bgColor, cellSize } = options;

  let canvasW = 0;
  let canvasH = 0;
  const cols = layout === 'horizontal' ? imgs.length : layout === 'vertical' ? 1 : Math.max(2, columns);
  const rows = Math.ceil(imgs.length / cols);

  canvasW = cols * cellSize + (cols + 1) * gap;
  canvasH = rows * cellSize + (rows + 1) * gap;

  const canvas = document.createElement('canvas');
  canvas.width = canvasW;
  canvas.height = canvasH;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = bgColor || '#FFFFFF';
  ctx.fillRect(0, 0, canvasW, canvasH);

  imgs.forEach((img, idx) => {
    const col = idx % cols;
    const row = Math.floor(idx / cols);
    const x = gap + col * (cellSize + gap);
    const y = gap + row * (cellSize + gap);
    const scale = Math.max(cellSize / img.naturalWidth, cellSize / img.naturalHeight);
    const dw = img.naturalWidth * scale;
    const dh = img.naturalHeight * scale;
    ctx.save();
    ctx.beginPath();
    ctx.rect(x, y, cellSize, cellSize);
    ctx.clip();
    ctx.drawImage(img, x + (cellSize - dw) / 2, y + (cellSize - dh) / 2, dw, dh);
    ctx.restore();
  });

  const blob = await new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Collage render failed'))), 'image/png')
  );
  return {
    id: 'collage_png',
    name: `documaster_collage_${imgs.length}.png`,
    blob,
    mimeType: 'image/png',
    size: blob.size,
    previewUrl: URL.createObjectURL(blob),
    meta: { Dimensions: `${canvasW} × ${canvasH}px`, Images: imgs.length },
  };
}
