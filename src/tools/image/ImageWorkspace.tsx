import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Download,
  FlipHorizontal,
  FlipVertical,
  Grid,
  Play,
  RotateCcw,
  RotateCw,
  Sliders,
} from 'lucide-react';
import { ProgressPanel } from '../../components/ProgressPanel';
import { ResultDownloadPanel } from '../../components/ResultDownloadPanel';
import { UniversalUploader } from '../../components/UniversalUploader';
import { usePlatform } from '../../context/PlatformContext';
import {
  convertBatchImages,
  createCollageImage,
  loadImageElement,
  renderEditedImageToCanvas,
  type ImageEditState,
  type ImageTargetFormat,
} from '../../services/imageService';
import type { OutputFileResult, ProcessingReport, ToolDefinition } from '../../types/platform';
import { formatBytes, reportTelemetry, stripExt } from '../../utils/fileUtils';

const DEFAULT_EDIT: ImageEditState = {
  width: 0,
  height: 0,
  rotate: 0,
  flipH: false,
  flipV: false,
  brightness: 100,
  contrast: 100,
  saturation: 100,
  blur: 0,
  sharpen: false,
  grayscale: false,
  filterPreset: 'none',
  cropX: 0,
  cropY: 0,
  cropW: 100,
  cropH: 100,
  borderWidth: 0,
  borderColor: '#0F172A',
  cornerRadius: 0,
  overlayText: '',
  overlayTextColor: '#FFFFFF',
  overlayTextSize: 32,
  watermarkText: '',
  removeBgMode: 'none',
  removeBgTolerance: 30,
  bgColor: 'transparent',
  outputFormat: 'png',
  quality: 0.9,
};

export const ImageWorkspace: React.FC<{ tool: ToolDefinition }> = ({ tool }) => {
  const { authToken } = usePlatform();
  const [files, setFiles] = useState<File[]>([]);
  const [mode, setMode] = useState<'convert' | 'edit' | 'collage' | 'info'>(() =>
    tool.id === 'image-info'
      ? 'info'
      : tool.id === 'image-collage'
      ? 'collage'
      : tool.id === 'image-editor' || tool.id === 'image-resizer'
      ? 'edit'
      : 'convert'
  );

  // Batch convert state
  const [targetFormat, setTargetFormat] = useState<ImageTargetFormat>('png');
  const [convQuality, setConvQuality] = useState(0.88);
  const [convWidth, setConvWidth] = useState<string>('');
  const [convDpi, setConvDpi] = useState<string>('');
  const [convBg, setConvBg] = useState('#FFFFFF');

  // Visual studio edit state
  const previewCanvasRef = useRef<HTMLCanvasElement>(null);
  const [loadedImg, setLoadedImg] = useState<HTMLImageElement | null>(null);
  const [edit, setEdit] = useState<ImageEditState>(DEFAULT_EDIT);
  const [lockAspect, setLockAspect] = useState(true);

  // Collage state
  const [collageLayout, setCollageLayout] = useState<'grid' | 'horizontal' | 'vertical'>('grid');
  const [collageCols, setCollageCols] = useState(2);
  const [collageGap, setCollageGap] = useState(12);
  const [collageBg, setCollageBg] = useState('#FFFFFF');
  const [collageCell, setCollageCell] = useState(480);

  // Info/EXIF state
  const [imgInfo, setImgInfo] = useState<Record<string, unknown> | null>(null);

  const [processing, setProcessing] = useState(false);
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [report, setReport] = useState<ProcessingReport | null>(null);

  useEffect(() => {
    setMode(
      tool.id === 'image-info'
        ? 'info'
        : tool.id === 'image-collage'
        ? 'collage'
        : tool.id === 'image-editor' || tool.id === 'image-resizer'
        ? 'edit'
        : 'convert'
    );
    setReport(null);
    setError(null);
    setImgInfo(null);
  }, [tool.id]);

  // Load image into studio editor
  useEffect(() => {
    let active = true;
    if (mode !== 'edit' || files.length === 0) {
      setLoadedImg(null);
      return;
    }
    loadImageElement(files[0])
      .then((img) => {
        if (!active) return;
        setLoadedImg(img);
        setEdit({ ...DEFAULT_EDIT, width: img.naturalWidth, height: img.naturalHeight });
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : 'Unable to load image.');
      });
    return () => {
      active = false;
    };
  }, [mode, files]);

  // Live re-render edited image preview
  useEffect(() => {
    if (!loadedImg || !previewCanvasRef.current) return;
    renderEditedImageToCanvas(loadedImg, previewCanvasRef.current, edit);
  }, [loadedImg, edit]);

  const handleBatchConvert = async () => {
    if (files.length === 0) return;
    setProcessing(true);
    setProgress(10);
    setError(null);
    setReport(null);
    const started = Date.now();
    try {
      const res = await convertBatchImages(
        files,
        {
          format: targetFormat,
          quality: convQuality,
          width: convWidth ? Number(convWidth) : undefined,
          dpi: convDpi ? Number(convDpi) : undefined,
          backgroundColor: convBg,
        },
        setProgress
      );
      setReport(res);
      void reportTelemetry(
        { toolId: tool.id, toolName: tool.name, fileName: files[0].name, success: true, durationMs: Date.now() - started },
        authToken
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Image conversion failed.';
      setError(msg);
    } finally {
      setProcessing(false);
    }
  };

  const handleExportEdited = async (alsoThumbnails = false) => {
    if (!previewCanvasRef.current || files.length === 0) return;
    setProcessing(true);
    setProgress(30);
    setError(null);
    const started = Date.now();
    try {
      const mime =
        edit.outputFormat === 'jpg'
          ? 'image/jpeg'
          : edit.outputFormat === 'webp'
          ? 'image/webp'
          : 'image/png';
      const outputs: OutputFileResult[] = [];
      const base = stripExt(files[0].name);

      if (alsoThumbnails && loadedImg) {
        const sizes = [128, 256, 512, 1024];
        for (const s of sizes) {
          const c = document.createElement('canvas');
          const ratio = loadedImg.naturalHeight / Math.max(1, loadedImg.naturalWidth);
          renderEditedImageToCanvas(loadedImg, c, { ...edit, width: s, height: Math.round(s * ratio) });
          const blob = await new Promise<Blob>((resolve, reject) =>
            c.toBlob((b) => (b ? resolve(b) : reject(new Error('Thumbnail export failed'))), mime, edit.quality)
          );
          outputs.push({
            id: `${base}_${s}px`,
            name: `${base}_${s}px.${edit.outputFormat}`,
            blob,
            mimeType: mime,
            size: blob.size,
            previewUrl: URL.createObjectURL(blob),
            meta: { Size: `${c.width} × ${c.height}px` },
          });
        }
      } else {
        const blob = await new Promise<Blob>((resolve, reject) =>
          previewCanvasRef.current!.toBlob(
            (b) => (b ? resolve(b) : reject(new Error('Failed to encode edited image'))),
            mime,
            edit.quality
          )
        );
        const origSize = files[0].size;
        const savedPct = origSize > 0 ? (((origSize - blob.size) / origSize) * 100).toFixed(1) : '0';
        outputs.push({
          id: `${base}_edited`,
          name: `${base}_edited.${edit.outputFormat}`,
          blob,
          mimeType: mime,
          size: blob.size,
          previewUrl: URL.createObjectURL(blob),
          meta: {
            Dimensions: `${previewCanvasRef.current.width} × ${previewCanvasRef.current.height}px`,
            Delta: `${Number(savedPct) >= 0 ? `-${savedPct}%` : `+${Math.abs(Number(savedPct))}%`}`,
          },
        });
      }

      setProgress(100);
      setReport({
        outputs,
        stats: [
          { label: 'Original Size', value: formatBytes(files[0].size) },
          { label: 'Export Size', value: formatBytes(outputs[0].size) },
          { label: 'Dimensions', value: `${previewCanvasRef.current.width} × ${previewCanvasRef.current.height}px` },
        ],
      });
      void reportTelemetry(
        { toolId: tool.id, toolName: tool.name, fileName: files[0].name, success: true, durationMs: Date.now() - started },
        authToken
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Export failed.');
    } finally {
      setProcessing(false);
    }
  };

  const handleBuildCollage = async () => {
    setProcessing(true);
    setProgress(40);
    setError(null);
    try {
      const out = await createCollageImage(files, {
        layout: collageLayout,
        columns: collageCols,
        gap: collageGap,
        bgColor: collageBg,
        cellSize: collageCell,
      });
      setProgress(100);
      setReport({ outputs: [out] });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Collage creation failed.');
    } finally {
      setProcessing(false);
    }
  };

  const handleInspect = async () => {
    if (files.length === 0) return;
    setProcessing(true);
    setProgress(45);
    setError(null);
    try {
      const fd = new FormData();
      fd.append('file', files[0]);
      const resp = await fetch('/api/image/inspect', { method: 'POST', body: fd });
      if (!resp.ok) throw new Error('Unable to read image metadata.');
      const data = await resp.json();
      setImgInfo(data);
      setProgress(100);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Inspection failed.');
    } finally {
      setProcessing(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Mode Switcher Tabs */}
      <div className="flex flex-wrap gap-1.5 p-1 rounded-xl bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 w-fit">
        {(
          [
            ['convert', 'Batch Format Converter'],
            ['edit', 'Visual Image Editor'],
            ['collage', 'Collage & Combiner'],
            ['info', 'Image Info & EXIF'],
          ] as const
        ).map(([m, label]) => (
          <button
            key={m}
            type="button"
            onClick={() => {
              setMode(m);
              setReport(null);
              setError(null);
            }}
            className={`px-3.5 py-1.5 text-xs font-semibold rounded-lg transition-colors cursor-pointer ${
              mode === m
                ? 'bg-white dark:bg-slate-800 text-slate-950 dark:text-white shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      <UniversalUploader
        accept={tool.accept || 'image/*'}
        acceptLabel="JPG, PNG, WebP, BMP, TIFF, SVG, GIF, AVIF, HEIC"
        multiple={mode === 'convert' || mode === 'collage'}
        allowReorder={mode === 'collage'}
        files={files}
        onFilesChange={(next) => {
          setFiles(next);
          setReport(null);
          setImgInfo(null);
        }}
      />

      {/* CONVERT MODE */}
      {mode === 'convert' && files.length > 0 && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 p-5 space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Target Format
              </label>
              <select
                value={targetFormat}
                onChange={(e) => setTargetFormat(e.target.value as ImageTargetFormat)}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm"
              >
                <option value="jpg">JPG (.jpg)</option>
                <option value="png">PNG (.png)</option>
                <option value="webp">WebP (.webp)</option>
                <option value="avif">AVIF (.avif)</option>
                <option value="tiff">TIFF (.tiff)</option>
                <option value="bmp">BMP (.bmp)</option>
                <option value="gif">GIF (.gif)</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Quality ({Math.round(convQuality * 100)}%)
              </label>
              <input
                type="range"
                min={0.2}
                max={1}
                step={0.05}
                value={convQuality}
                onChange={(e) => setConvQuality(Number(e.target.value))}
                className="w-full mt-2 accent-blue-700"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Resize Width (px, optional)
              </label>
              <input
                type="number"
                value={convWidth}
                onChange={(e) => setConvWidth(e.target.value)}
                placeholder="Original"
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Resolution DPI (optional)
              </label>
              <input
                type="number"
                value={convDpi}
                onChange={(e) => setConvDpi(e.target.value)}
                placeholder="e.g. 300"
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Matte Background
              </label>
              <input
                type="color"
                value={convBg}
                onChange={(e) => setConvBg(e.target.value)}
                className="h-9 w-full rounded border border-slate-300 dark:border-slate-700 cursor-pointer"
              />
            </div>
          </div>

          <button
            type="button"
            onClick={handleBatchConvert}
            disabled={processing}
            className="inline-flex items-center gap-2 rounded-lg bg-blue-700 hover:bg-blue-800 px-5 py-2.5 text-sm font-semibold text-white cursor-pointer"
          >
            <Play className="w-4 h-4" />
            Convert {files.length} {files.length === 1 ? 'Image' : 'Images'} to {targetFormat.toUpperCase()}
          </button>
        </div>
      )}

      {/* VISUAL STUDIO EDITOR */}
      {mode === 'edit' && loadedImg && (
        <div className="grid grid-cols-1 xl:grid-cols-3 gap-6">
          <div className="xl:col-span-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-950 p-4 flex flex-col items-center justify-center min-h-[420px]">
            <canvas
              ref={previewCanvasRef}
              className="max-w-full max-h-[540px] object-contain shadow-md rounded bg-[repeating-conic-gradient(#e2e8f0_0%_25%,transparent_0%_50%)] bg-[length:16px_16px]"
            />
            <p className="mt-3 text-xs font-mono text-slate-500 tabular-nums">
              Output: {edit.width} × {edit.height} px · Format: {edit.outputFormat.toUpperCase()}
            </p>
          </div>

          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 p-4 space-y-4 max-h-[620px] overflow-y-auto text-xs">
            <div className="flex items-center justify-between">
              <span className="font-display text-sm font-semibold text-slate-900 dark:text-white flex items-center gap-1.5">
                <Sliders className="w-4 h-4 text-blue-600" />
                Studio Controls
              </span>
              <button
                type="button"
                onClick={() => setEdit({ ...DEFAULT_EDIT, width: loadedImg.naturalWidth, height: loadedImg.naturalHeight })}
                className="inline-flex items-center gap-1 text-slate-500 hover:text-slate-900 cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" /> Reset
              </button>
            </div>

            {/* Transform */}
            <div className="space-y-2 pb-3 border-b border-slate-200 dark:border-slate-800">
              <p className="font-semibold text-slate-700 dark:text-slate-300">Resize & Transform</p>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="text-[11px] text-slate-500">Width (px)</label>
                  <input
                    type="number"
                    value={edit.width}
                    onChange={(e) => {
                      const w = Math.max(16, Number(e.target.value));
                      const h = lockAspect
                        ? Math.round((w / Math.max(1, loadedImg.naturalWidth)) * loadedImg.naturalHeight)
                        : edit.height;
                      setEdit({ ...edit, width: w, height: h });
                    }}
                    className="w-full rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1 font-mono"
                  />
                </div>
                <div>
                  <label className="text-[11px] text-slate-500">Height (px)</label>
                  <input
                    type="number"
                    value={edit.height}
                    onChange={(e) => {
                      const h = Math.max(16, Number(e.target.value));
                      const w = lockAspect
                        ? Math.round((h / Math.max(1, loadedImg.naturalHeight)) * loadedImg.naturalWidth)
                        : edit.width;
                      setEdit({ ...edit, width: w, height: h });
                    }}
                    className="w-full rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1 font-mono"
                  />
                </div>
              </div>
              <label className="inline-flex items-center gap-1.5 text-slate-600 dark:text-slate-400 cursor-pointer">
                <input type="checkbox" checked={lockAspect} onChange={(e) => setLockAspect(e.target.checked)} className="accent-blue-700" />
                Lock aspect ratio
              </label>

              <div className="flex flex-wrap gap-1.5 pt-1">
                <button
                  type="button"
                  onClick={() => setEdit({ ...edit, rotate: (edit.rotate + 90) % 360 })}
                  className="inline-flex items-center gap-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1 cursor-pointer"
                >
                  <RotateCw className="w-3.5 h-3.5" /> 90°
                </button>
                <button
                  type="button"
                  onClick={() => setEdit({ ...edit, flipH: !edit.flipH })}
                  className="inline-flex items-center gap-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1 cursor-pointer"
                >
                  <FlipHorizontal className="w-3.5 h-3.5" /> Flip H
                </button>
                <button
                  type="button"
                  onClick={() => setEdit({ ...edit, flipV: !edit.flipV })}
                  className="inline-flex items-center gap-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1 cursor-pointer"
                >
                  <FlipVertical className="w-3.5 h-3.5" /> Flip V
                </button>
              </div>
            </div>

            {/* Crop % */}
            <div className="space-y-2 pb-3 border-b border-slate-200 dark:border-slate-800">
              <p className="font-semibold text-slate-700 dark:text-slate-300">Crop Region (%)</p>
              <div className="grid grid-cols-2 gap-2">
                <label className="text-[11px]">X Offset: {edit.cropX}%
                  <input type="range" min={0} max={50} value={edit.cropX} onChange={(e) => setEdit({ ...edit, cropX: Number(e.target.value) })} className="w-full accent-blue-700" />
                </label>
                <label className="text-[11px]">Y Offset: {edit.cropY}%
                  <input type="range" min={0} max={50} value={edit.cropY} onChange={(e) => setEdit({ ...edit, cropY: Number(e.target.value) })} className="w-full accent-blue-700" />
                </label>
                <label className="text-[11px]">Crop W: {edit.cropW}%
                  <input type="range" min={20} max={100} value={edit.cropW} onChange={(e) => setEdit({ ...edit, cropW: Number(e.target.value) })} className="w-full accent-blue-700" />
                </label>
                <label className="text-[11px]">Crop H: {edit.cropH}%
                  <input type="range" min={20} max={100} value={edit.cropH} onChange={(e) => setEdit({ ...edit, cropH: Number(e.target.value) })} className="w-full accent-blue-700" />
                </label>
              </div>
            </div>

            {/* Adjustments & Filters */}
            <div className="space-y-2 pb-3 border-b border-slate-200 dark:border-slate-800">
              <p className="font-semibold text-slate-700 dark:text-slate-300">Color, Light & Filters</p>
              <label className="block">Brightness ({edit.brightness}%)
                <input type="range" min={40} max={180} value={edit.brightness} onChange={(e) => setEdit({ ...edit, brightness: Number(e.target.value) })} className="w-full accent-blue-700" />
              </label>
              <label className="block">Contrast ({edit.contrast}%)
                <input type="range" min={40} max={180} value={edit.contrast} onChange={(e) => setEdit({ ...edit, contrast: Number(e.target.value) })} className="w-full accent-blue-700" />
              </label>
              <label className="block">Saturation ({edit.saturation}%)
                <input type="range" min={0} max={200} value={edit.saturation} onChange={(e) => setEdit({ ...edit, saturation: Number(e.target.value) })} className="w-full accent-blue-700" />
              </label>
              <label className="block">Blur ({edit.blur}px)
                <input type="range" min={0} max={12} step={0.5} value={edit.blur} onChange={(e) => setEdit({ ...edit, blur: Number(e.target.value) })} className="w-full accent-blue-700" />
              </label>
              <div className="flex flex-wrap gap-3 pt-1">
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input type="checkbox" checked={edit.grayscale} onChange={(e) => setEdit({ ...edit, grayscale: e.target.checked })} className="accent-blue-700" /> Grayscale
                </label>
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input type="checkbox" checked={edit.sharpen} onChange={(e) => setEdit({ ...edit, sharpen: e.target.checked })} className="accent-blue-700" /> Sharpen
                </label>
              </div>
              <select
                value={edit.filterPreset}
                onChange={(e) => setEdit({ ...edit, filterPreset: e.target.value as ImageEditState['filterPreset'] })}
                className="w-full rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1.5"
              >
                <option value="none">Preset: Original</option>
                <option value="enhance">Auto Enhance</option>
                <option value="sepia">Sepia</option>
                <option value="warm">Warm</option>
                <option value="cool">Cool</option>
                <option value="vintage">Vintage</option>
              </select>
            </div>

            {/* Borders, Corners, Text, Watermark, Background */}
            <div className="space-y-2 pb-3 border-b border-slate-200 dark:border-slate-800">
              <p className="font-semibold text-slate-700 dark:text-slate-300">Styling, Overlays & Background</p>
              <div className="grid grid-cols-2 gap-2">
                <label>Border ({edit.borderWidth}px)
                  <input type="range" min={0} max={40} value={edit.borderWidth} onChange={(e) => setEdit({ ...edit, borderWidth: Number(e.target.value) })} className="w-full accent-blue-700" />
                </label>
                <label>Corners ({edit.cornerRadius}px)
                  <input type="range" min={0} max={180} value={edit.cornerRadius} onChange={(e) => setEdit({ ...edit, cornerRadius: Number(e.target.value) })} className="w-full accent-blue-700" />
                </label>
              </div>
              <input
                type="text"
                value={edit.overlayText}
                onChange={(e) => setEdit({ ...edit, overlayText: e.target.value })}
                placeholder="Caption text..."
                className="w-full rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5"
              />
              <input
                type="text"
                value={edit.watermarkText}
                onChange={(e) => setEdit({ ...edit, watermarkText: e.target.value })}
                placeholder="Diagonal watermark..."
                className="w-full rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5"
              />
              <select
                value={edit.removeBgMode}
                onChange={(e) => setEdit({ ...edit, removeBgMode: e.target.value as 'none' | 'white' | 'dark' })}
                className="w-full rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1.5"
              >
                <option value="none">Background: Keep Original</option>
                <option value="white">Remove Solid White Background</option>
                <option value="dark">Remove Solid Dark Background</option>
              </select>
            </div>

            {/* Export Options */}
            <div className="space-y-2.5">
              <div className="grid grid-cols-2 gap-2">
                <select
                  value={edit.outputFormat}
                  onChange={(e) => setEdit({ ...edit, outputFormat: e.target.value as 'png' | 'jpg' | 'webp' })}
                  className="rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1.5"
                >
                  <option value="png">PNG</option>
                  <option value="jpg">JPG</option>
                  <option value="webp">WebP</option>
                </select>
                <input
                  type="range"
                  min={0.3}
                  max={1}
                  step={0.05}
                  value={edit.quality}
                  onChange={(e) => setEdit({ ...edit, quality: Number(e.target.value) })}
                  className="accent-blue-700"
                />
              </div>
              <div className="flex flex-col gap-2">
                <button
                  type="button"
                  onClick={() => handleExportEdited(false)}
                  className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg bg-blue-700 hover:bg-blue-800 py-2 font-semibold text-white cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" /> Export Edited Image
                </button>
                <button
                  type="button"
                  onClick={() => handleExportEdited(true)}
                  className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 py-2 font-medium text-slate-700 dark:text-slate-200 cursor-pointer"
                >
                  Generate Multi-Size Thumbnails (128–1024px)
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* COLLAGE MODE */}
      {mode === 'collage' && files.length >= 2 && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 p-5 space-y-4">
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Layout</label>
              <select
                value={collageLayout}
                onChange={(e) => setCollageLayout(e.target.value as 'grid' | 'horizontal' | 'vertical')}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm"
              >
                <option value="grid">Grid Collage</option>
                <option value="horizontal">Horizontal Strip</option>
                <option value="vertical">Vertical Strip</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Columns</label>
              <input type="number" min={1} max={6} value={collageCols} onChange={(e) => setCollageCols(Number(e.target.value))} className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm font-mono" />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Spacing (px)</label>
              <input type="number" min={0} max={64} value={collageGap} onChange={(e) => setCollageGap(Number(e.target.value))} className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm font-mono" />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Tile Size (px)</label>
              <input type="number" min={160} max={1200} value={collageCell} onChange={(e) => setCollageCell(Number(e.target.value))} className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm font-mono" />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Background</label>
              <input type="color" value={collageBg} onChange={(e) => setCollageBg(e.target.value)} className="h-9 w-full rounded border border-slate-300 cursor-pointer" />
            </div>
          </div>
          <button
            type="button"
            onClick={handleBuildCollage}
            disabled={processing}
            className="inline-flex items-center gap-2 rounded-lg bg-blue-700 hover:bg-blue-800 px-5 py-2.5 text-sm font-semibold text-white cursor-pointer"
          >
            <Grid className="w-4 h-4" /> Create Collage ({files.length} Images)
          </button>
        </div>
      )}

      {/* INFO / EXIF MODE */}
      {mode === 'info' && files.length > 0 && (
        <div className="space-y-4">
          <button
            type="button"
            onClick={handleInspect}
            disabled={processing}
            className="inline-flex items-center gap-2 rounded-lg bg-blue-700 hover:bg-blue-800 px-5 py-2.5 text-sm font-semibold text-white cursor-pointer"
          >
            Inspect Dimensions, Color Space & EXIF
          </button>

          {imgInfo && (
            <dl className="grid grid-cols-2 sm:grid-cols-4 gap-px rounded-xl overflow-hidden border border-slate-200 dark:border-slate-800 bg-slate-200 dark:bg-slate-800">
              {[
                ['Dimensions', `${imgInfo.width} × ${imgInfo.height} px`],
                ['Format', String(imgInfo.format).toUpperCase()],
                ['File Size', formatBytes(Number(imgInfo.size || 0))],
                ['Resolution (DPI)', `${imgInfo.density || 72} DPI`],
                ['Color Space', String(imgInfo.space)],
                ['Channels / Alpha', `${imgInfo.channels} ch · ${imgInfo.hasAlpha ? 'Alpha' : 'Opaque'}`],
                ['EXIF Metadata', imgInfo.hasExif ? 'Present' : 'None'],
                ['Dominant Color', String(imgInfo.dominantColor || '—')],
              ].map(([k, v]) => (
                <div key={k} className="bg-white dark:bg-slate-950 p-4">
                  <dt className="text-xs text-slate-500">{k}</dt>
                  <dd className="mt-1 font-mono text-sm font-semibold text-slate-900 dark:text-white tabular-nums">{v}</dd>
                </div>
              ))}
            </dl>
          )}
        </div>
      )}

      {processing && <ProgressPanel progress={progress} statusLabel="Processing image..." />}

      {error && (
        <div role="alert" className="rounded-xl border border-rose-200 dark:border-rose-900/60 bg-rose-50 dark:bg-rose-950/40 p-4 flex items-start gap-3 text-sm text-rose-800 dark:text-rose-200">
          <AlertCircle className="w-5 h-5 text-rose-600 shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      )}

      {report && (
        <ResultDownloadPanel
          report={report}
          zipName="documaster_images.zip"
          onReset={() => setReport(null)}
        />
      )}
    </div>
  );
};
