import sharp from 'sharp';

export type ServerImageFormat = 'jpeg' | 'png' | 'webp' | 'tiff' | 'avif' | 'gif';

export interface ServerImageOptions {
  format: ServerImageFormat;
  quality?: number;
  width?: number;
  height?: number;
  fit?: 'inside' | 'cover' | 'fill' | 'contain';
  rotate?: number;
  flipHorizontal?: boolean;
  flipVertical?: boolean;
  grayscale?: boolean;
  blur?: number;
  sharpen?: boolean;
  brightness?: number;
  saturation?: number;
  backgroundColor?: string;
  dpi?: number;
}

export async function processImageWithSharp(
  inputBuffer: Buffer,
  options: ServerImageOptions
): Promise<{ buffer: Buffer; mimeType: string; width: number; height: number; format: string }> {
  let pipeline = sharp(inputBuffer, { failOn: 'none' }).rotate();

  if (options.rotate && options.rotate % 360 !== 0) {
    pipeline = pipeline.rotate(options.rotate, {
      background: options.backgroundColor || { r: 255, g: 255, b: 255, alpha: 1 },
    });
  }

  if (options.flipHorizontal) pipeline = pipeline.flop();
  if (options.flipVertical) pipeline = pipeline.flip();

  if (options.width || options.height) {
    pipeline = pipeline.resize({
      width: options.width ? Math.min(8000, Math.max(1, Math.round(options.width))) : undefined,
      height: options.height ? Math.min(8000, Math.max(1, Math.round(options.height))) : undefined,
      fit: options.fit || 'inside',
      withoutEnlargement: false,
    });
  }

  if (options.brightness !== undefined || options.saturation !== undefined) {
    pipeline = pipeline.modulate({
      brightness: options.brightness ?? 1,
      saturation: options.saturation ?? 1,
    });
  }

  if (options.grayscale) pipeline = pipeline.grayscale();
  if (options.blur && options.blur > 0.3) pipeline = pipeline.blur(Math.min(20, options.blur));
  if (options.sharpen) pipeline = pipeline.sharpen();

  if (options.backgroundColor && (options.format === 'jpeg' || options.format === 'tiff')) {
    pipeline = pipeline.flatten({ background: options.backgroundColor });
  }

  if (options.dpi && options.dpi > 0) {
    pipeline = pipeline.withMetadata({ density: Math.min(1200, Math.max(36, Math.round(options.dpi))) });
  }

  const quality = Math.min(100, Math.max(10, Math.round(options.quality ?? 85)));

  let mimeType = 'image/png';
  switch (options.format) {
    case 'jpeg':
      pipeline = pipeline.jpeg({ quality, mozjpeg: true });
      mimeType = 'image/jpeg';
      break;
    case 'png':
      pipeline = pipeline.png({ compressionLevel: 9, palette: quality < 80 });
      mimeType = 'image/png';
      break;
    case 'webp':
      pipeline = pipeline.webp({ quality });
      mimeType = 'image/webp';
      break;
    case 'tiff':
      pipeline = pipeline.tiff({ quality, compression: 'lzw' });
      mimeType = 'image/tiff';
      break;
    case 'avif':
      pipeline = pipeline.avif({ quality: Math.min(quality, 90) });
      mimeType = 'image/avif';
      break;
    case 'gif':
      pipeline = pipeline.gif();
      mimeType = 'image/gif';
      break;
  }

  const { data, info } = await pipeline.toBuffer({ resolveWithObject: true });
  return {
    buffer: data,
    mimeType,
    width: info.width,
    height: info.height,
    format: info.format,
  };
}

export async function inspectImageWithSharp(inputBuffer: Buffer) {
  const image = sharp(inputBuffer, { failOn: 'none' });
  const [meta, stats] = await Promise.all([image.metadata(), image.stats()]);
  return {
    width: meta.width ?? 0,
    height: meta.height ?? 0,
    format: meta.format ?? 'unknown',
    space: meta.space ?? 'unknown',
    channels: meta.channels ?? 0,
    depth: meta.depth ?? 'unknown',
    density: meta.density ?? 72,
    hasAlpha: Boolean(meta.hasAlpha),
    hasProfile: Boolean(meta.icc),
    hasExif: Boolean(meta.exif),
    orientation: meta.orientation ?? 1,
    size: inputBuffer.length,
    dominantColor: stats.dominant
      ? `rgb(${stats.dominant.r}, ${stats.dominant.g}, ${stats.dominant.b})`
      : null,
  };
}
