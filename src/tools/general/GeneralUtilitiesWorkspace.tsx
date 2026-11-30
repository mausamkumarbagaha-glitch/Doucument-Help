import React, { useEffect, useRef, useState } from 'react';
import { diffLines } from 'diff';
import JsBarcode from 'jsbarcode';
import jsQR from 'jsqr';
import JSZip from 'jszip';
import { AlertCircle, Archive, Check, Copy, Download, Play, QrCode } from 'lucide-react';
import { marked } from 'marked';
import QRCode from 'qrcode';
import { UniversalUploader } from '../../components/UniversalUploader';
import { createPdfFromStructuredText } from '../../services/pdfService';
import type { ToolDefinition } from '../../types/platform';
import { detectMagicFileType, downloadBlob, formatBytes, getExt, stripExt } from '../../utils/fileUtils';

type UtilTab = 'zip' | 'inspector' | 'codes' | 'devtext';

export const GeneralUtilitiesWorkspace: React.FC<{ tool: ToolDefinition }> = ({ tool }) => {
  const [tab, setTab] = useState<UtilTab>(() =>
    tool.id === 'zip-files'
      ? 'zip'
      : tool.id === 'file-inspector'
      ? 'inspector'
      : tool.id === 'qr-generator'
      ? 'codes'
      : 'devtext'
  );

  useEffect(() => {
    setTab(
      tool.id === 'zip-files'
        ? 'zip'
        : tool.id === 'file-inspector'
        ? 'inspector'
        : tool.id === 'qr-generator'
        ? 'codes'
        : 'devtext'
    );
  }, [tool.id]);

  // -------- ZIP STATE --------
  const [zipFiles, setZipFiles] = useState<File[]>([]);
  const [zipArchiveName, setZipArchiveName] = useState('documaster_archive.zip');
  const [unzipEntries, setUnzipEntries] = useState<Array<{ name: string; size: number; selected: boolean; entry: JSZip.JSZipObject }>>([]);

  // -------- INSPECTOR / HASH / RENAME STATE --------
  const [inspectFiles, setInspectFiles] = useState<File[]>([]);
  const [inspectedRows, setInspectedRows] = useState<
    Array<{
      name: string;
      size: number;
      type: string;
      detectedType: string;
      magicHex: string;
      extensionMatches: boolean;
      sha256: string;
      sha512: string;
      sha1: string;
    }>
  >([]);
  const [renamePrefix, setRenamePrefix] = useState('doc_');
  const [renameSuffix, setRenameSuffix] = useState('');
  const [renameFind, setRenameFind] = useState('');
  const [renameReplace, setRenameReplace] = useState('');

  // -------- QR & BARCODE STATE --------
  const [qrInput, setQrInput] = useState('https://documaster.app');
  const [qrSize, setQrSize] = useState(280);
  const [qrFg, setQrFg] = useState('#0F172A');
  const [qrBg, setQrBg] = useState('#FFFFFF');
  const [qrDataUrl, setQrDataUrl] = useState('');
  const [qrDecoded, setQrDecoded] = useState<string | null>(null);
  const [barcodeValue, setBarcodeValue] = useState('DM-2026-00481');
  const [barcodeFormat, setBarcodeFormat] = useState<'CODE128' | 'EAN13' | 'CODE39' | 'ITF14'>('CODE128');
  const barcodeSvgRef = useRef<SVGSVGElement>(null);

  // -------- DEV & TEXT UTILITIES STATE --------
  const [devMode, setDevMode] = useState<'base64' | 'json' | 'xml' | 'csv' | 'markdown' | 'texttools' | 'diff'>('json');
  const [textA, setTextA] = useState('{\n  "platform": "DocuMaster",\n  "tools": 65,\n  "localFirst": true\n}');
  const [textB, setTextB] = useState('');
  const [devOutput, setDevOutput] = useState('');
  const [devStatus, setDevStatus] = useState<{ ok: boolean; msg: string } | null>(null);
  const [csvTable, setCsvTable] = useState<string[][]>([]);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  // Generate QR code live
  useEffect(() => {
    if (tab !== 'codes' || !qrInput.trim()) return;
    QRCode.toDataURL(qrInput, {
      width: qrSize,
      margin: 2,
      color: { dark: qrFg, light: qrBg },
    })
      .then(setQrDataUrl)
      .catch(() => setQrDataUrl(''));
  }, [tab, qrInput, qrSize, qrFg, qrBg]);

  // Generate Barcode live
  useEffect(() => {
    if (tab !== 'codes' || !barcodeSvgRef.current || !barcodeValue.trim()) return;
    try {
      JsBarcode(barcodeSvgRef.current, barcodeValue.trim(), {
        format: barcodeFormat,
        lineColor: '#0F172A',
        background: '#FFFFFF',
        width: 2,
        height: 70,
        displayValue: true,
      });
      setError(null);
    } catch {
      setError(`Value "${barcodeValue}" is invalid for ${barcodeFormat} format (e.g. EAN13 requires 12–13 digits).`);
    }
  }, [tab, barcodeValue, barcodeFormat]);

  // ZIP handlers
  const handleCreateZip = async () => {
    if (zipFiles.length === 0) return;
    const zip = new JSZip();
    for (const f of zipFiles) {
      zip.file(f.name, f);
    }
    const blob = await zip.generateAsync({ type: 'blob', compression: 'DEFLATE' });
    downloadBlob(blob, zipArchiveName.endsWith('.zip') ? zipArchiveName : `${zipArchiveName}.zip`);
  };

  const handleLoadZipForExtract = async (file: File) => {
    setError(null);
    try {
      const zip = await JSZip.loadAsync(await file.arrayBuffer());
      const entries = Object.values(zip.files)
        .filter((e) => !e.dir)
        .map((e) => ({
          name: e.name,
          size: (e as unknown as { _data?: { uncompressedSize?: number } })._data?.uncompressedSize || 0,
          selected: true,
          entry: e,
        }));
      setUnzipEntries(entries);
    } catch {
      setError('Unable to open ZIP archive. Ensure the file is a valid .zip.');
    }
  };

  const handleExtractSelectedZip = async () => {
    const selected = unzipEntries.filter((e) => e.selected);
    if (selected.length === 0) return;
    for (const item of selected) {
      const blob = await item.entry.async('blob');
      downloadBlob(blob, item.name.split('/').pop() || item.name);
    }
  };

  // Inspector & Hash handler
  const handleInspectFiles = async () => {
    setError(null);
    const rows = [];
    const toHex = (buf: ArrayBuffer) =>
      Array.from(new Uint8Array(buf))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');

    for (const f of inspectFiles) {
      const [magic, ab] = await Promise.all([detectMagicFileType(f), f.arrayBuffer()]);
      const [h256, h512, h1] = await Promise.all([
        crypto.subtle.digest('SHA-256', ab),
        crypto.subtle.digest('SHA-512', ab),
        crypto.subtle.digest('SHA-1', ab),
      ]);
      rows.push({
        name: f.name,
        size: f.size,
        type: f.type || 'unknown',
        detectedType: magic.detectedType,
        magicHex: magic.magicHex,
        extensionMatches: magic.extensionMatches,
        sha256: toHex(h256),
        sha512: toHex(h512),
        sha1: toHex(h1),
      });
    }
    setInspectedRows(rows);
  };

  const handleBatchRenameZip = async () => {
    if (inspectFiles.length === 0) return;
    const zip = new JSZip();
    inspectFiles.forEach((f, idx) => {
      const ext = getExt(f.name);
      let base = stripExt(f.name);
      if (renameFind) base = base.split(renameFind).join(renameReplace);
      const nextName = `${renamePrefix}${base}${renameSuffix}_${String(idx + 1).padStart(2, '0')}${ext ? `.${ext}` : ''}`;
      zip.file(nextName, f);
    });
    const blob = await zip.generateAsync({ type: 'blob' });
    downloadBlob(blob, 'renamed_files.zip');
  };

  // QR Reader from uploaded image
  const handleReadQrImage = async (file: File | undefined) => {
    if (!file) return;
    setError(null);
    setQrDecoded(null);
    const url = URL.createObjectURL(file);
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('Invalid image'));
        el.src = url;
      });
      const c = document.createElement('canvas');
      c.width = img.naturalWidth;
      c.height = img.naturalHeight;
      const ctx = c.getContext('2d')!;
      ctx.drawImage(img, 0, 0);
      const imgData = ctx.getImageData(0, 0, c.width, c.height);
      const code = jsQR(imgData.data, c.width, c.height);
      if (code) {
        setQrDecoded(code.data);
      } else {
        setError('No QR code was detected in that image. Try cropping closer to the QR pattern.');
      }
    } finally {
      URL.revokeObjectURL(url);
    }
  };

  // Dev & Text utility runners
  const formatXml = (xml: string): string => {
    const parser = new DOMParser();
    const doc = parser.parseFromString(xml, 'application/xml');
    const errNode = doc.querySelector('parsererror');
    if (errNode) {
      throw new Error(errNode.textContent || 'Invalid XML syntax');
    }
    const serialized = new XMLSerializer().serializeToString(doc);
    const reg = /(>)(<)(\/*)/g;
    const formatted = serialized.replace(reg, '$1\n$2$3');
    let pad = 0;
    return formatted
      .split('\n')
      .map((line) => {
        let indent = 0;
        if (line.match(/.+<\/\w[^>]*>$/)) indent = 0;
        else if (line.match(/^<\/\w/) && pad > 0) pad -= 1;
        else if (line.match(/^<\w[^>]*[^/]>.*$/)) indent = 1;
        const out = '  '.repeat(pad) + line;
        pad += indent;
        return out;
      })
      .join('\n');
  };

  const runDevAction = async (sub?: string) => {
    setDevStatus(null);
    setError(null);
    try {
      if (devMode === 'json') {
        const parsed = JSON.parse(textA);
        const formatted = sub === 'minify' ? JSON.stringify(parsed) : JSON.stringify(parsed, null, 2);
        setDevOutput(formatted);
        setDevStatus({ ok: true, msg: 'Valid JSON' });
      } else if (devMode === 'xml') {
        const formatted = formatXml(textA);
        setDevOutput(formatted);
        setDevStatus({ ok: true, msg: 'Valid XML' });
      } else if (devMode === 'base64') {
        if (sub === 'decode') {
          const bin = atob(textA.trim());
          const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
          setDevOutput(new TextDecoder().decode(bytes));
          setDevStatus({ ok: true, msg: 'Decoded from Base64' });
        } else {
          const bytes = new TextEncoder().encode(textA);
          let bin = '';
          bytes.forEach((b) => (bin += String.fromCharCode(b)));
          setDevOutput(btoa(bin));
          setDevStatus({ ok: true, msg: 'Encoded to Base64' });
        }
      } else if (devMode === 'csv') {
        const rows = textA
          .split(/\r?\n/)
          .filter((l) => l.trim())
          .map((l) => l.split(',').map((c) => c.trim().replace(/^"|"$/g, '')));
        setCsvTable(rows);
        setDevStatus({ ok: true, msg: `Parsed ${rows.length} rows` });
      } else if (devMode === 'markdown') {
        if (sub === 'pdf') {
          const out = await createPdfFromStructuredText('Markdown Document', textA.split(/\r?\n/), {
            pageSize: 'A4',
            orientation: 'portrait',
            marginPt: 44,
            imageFit: 'contain',
            backgroundColor: '#ffffff',
            addPageNumbers: true,
            documentTitle: 'Markdown Export',
          });
          downloadBlob(out.blob, 'markdown_export.pdf');
        } else {
          const html = await marked.parse(textA);
          setDevOutput(html);
          setDevStatus({ ok: true, msg: 'Compiled Markdown to HTML' });
        }
      } else if (devMode === 'texttools') {
        if (sub === 'upper') setDevOutput(textA.toUpperCase());
        else if (sub === 'lower') setDevOutput(textA.toLowerCase());
        else if (sub === 'title') setDevOutput(textA.replace(/\w\S*/g, (t) => t[0].toUpperCase() + t.slice(1).toLowerCase()));
        else if (sub === 'camel')
          setDevOutput(
            textA
              .toLowerCase()
              .replace(/[^a-zA-Z0-9]+(.)/g, (_, chr) => chr.toUpperCase())
          );
        else if (sub === 'snake') setDevOutput(textA.trim().toLowerCase().replace(/[^a-z0-9]+/g, '_'));
        else if (sub === 'dedupe') {
          const lines = textA.split(/\r?\n/);
          const unique = Array.from(new Set(lines));
          setDevOutput(unique.join('\n'));
          setDevStatus({ ok: true, msg: `Removed ${lines.length - unique.length} duplicate line(s)` });
        }
      }
    } catch (err) {
      setDevStatus({ ok: false, msg: err instanceof Error ? err.message : 'Validation failed' });
    }
  };

  const wordCount = textA.trim() ? textA.trim().split(/\s+/).length : 0;
  const charCount = textA.length;
  const lineCount = textA ? textA.split(/\r?\n/).length : 0;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap gap-1.5 p-1 rounded-xl bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 w-fit">
        {(
          [
            ['zip', 'ZIP Creator & Extractor'],
            ['inspector', 'File Inspector, Hashes & Renamer'],
            ['codes', 'QR Code & Barcode Studio'],
            ['devtext', 'Base64, JSON, XML, CSV, Markdown & Text'],
          ] as Array<[UtilTab, string]>
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => {
              setTab(id);
              setError(null);
            }}
            className={`px-3.5 py-1.5 text-xs font-semibold rounded-lg cursor-pointer ${
              tab === id
                ? 'bg-white dark:bg-slate-800 text-slate-950 dark:text-white shadow-xs'
                : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* TAB 1: ZIP ARCHIVES */}
      {tab === 'zip' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-5 space-y-4">
            <h3 className="font-display text-base font-semibold text-slate-950 dark:text-white">
              Create ZIP Archive
            </h3>
            <UniversalUploader
              accept="*/*"
              acceptLabel="Any files"
              multiple
              compact
              files={zipFiles}
              onFilesChange={setZipFiles}
            />
            {zipFiles.length > 0 && (
              <div className="flex items-center gap-3">
                <input
                  type="text"
                  value={zipArchiveName}
                  onChange={(e) => setZipArchiveName(e.target.value)}
                  className="flex-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono"
                />
                <button
                  type="button"
                  onClick={handleCreateZip}
                  className="inline-flex items-center gap-2 rounded-lg bg-blue-700 hover:bg-blue-800 px-4 py-2 text-sm font-semibold text-white cursor-pointer whitespace-nowrap"
                >
                  <Archive className="w-4 h-4" /> Create ZIP
                </button>
              </div>
            )}
          </div>

          <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-5 space-y-4">
            <h3 className="font-display text-base font-semibold text-slate-950 dark:text-white">
              Inspect & Extract ZIP Archive
            </h3>
            <input
              type="file"
              accept=".zip,application/zip"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void handleLoadZipForExtract(f);
              }}
              className="block w-full text-sm text-slate-600 file:mr-4 file:rounded-lg file:border-0 file:bg-slate-900 file:px-4 file:py-2 file:text-xs file:font-semibold file:text-white hover:file:bg-slate-800 cursor-pointer"
            />
            {unzipEntries.length > 0 && (
              <div className="space-y-3">
                <div className="max-h-60 overflow-y-auto rounded-lg border border-slate-200 dark:border-slate-800 divide-y divide-slate-100 dark:divide-slate-800">
                  {unzipEntries.map((item, idx) => (
                    <label key={item.name} className="flex items-center justify-between gap-2 px-3 py-2 text-xs cursor-pointer">
                      <span className="flex items-center gap-2 truncate">
                        <input
                          type="checkbox"
                          checked={item.selected}
                          onChange={(e) =>
                            setUnzipEntries((prev) =>
                              prev.map((x, i) => (i === idx ? { ...x, selected: e.target.checked } : x))
                            )
                          }
                          className="accent-blue-700"
                        />
                        <span className="font-mono truncate">{item.name}</span>
                      </span>
                      <span className="font-mono text-slate-500 shrink-0">{formatBytes(item.size)}</span>
                    </label>
                  ))}
                </div>
                <button
                  type="button"
                  onClick={handleExtractSelectedZip}
                  className="inline-flex items-center gap-2 rounded-lg bg-blue-700 hover:bg-blue-800 px-4 py-2 text-xs font-semibold text-white cursor-pointer"
                >
                  <Download className="w-4 h-4" /> Extract Selected ({unzipEntries.filter((e) => e.selected).length})
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 2: FILE INSPECTOR, MAGIC BYTES, HASHES & BATCH RENAME */}
      {tab === 'inspector' && (
        <div className="space-y-5">
          <UniversalUploader
            accept="*/*"
            acceptLabel="Any file format"
            multiple
            files={inspectFiles}
            onFilesChange={(next) => {
              setInspectFiles(next);
              setInspectedRows([]);
            }}
          />

          {inspectFiles.length > 0 && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 p-4 space-y-3">
                <h3 className="font-display text-sm font-semibold">Magic-Byte Detector, Size & Crypto Hashes</h3>
                <p className="text-xs text-slate-500">
                  Computes SHA-256, SHA-512, and SHA-1 digests locally using Web Crypto and verifies true binary headers.
                </p>
                <button
                  type="button"
                  onClick={handleInspectFiles}
                  className="inline-flex items-center gap-2 rounded-lg bg-blue-700 hover:bg-blue-800 px-4 py-2 text-xs font-semibold text-white cursor-pointer"
                >
                  <Play className="w-3.5 h-3.5" /> Inspect & Hash {inspectFiles.length} File(s)
                </button>
              </div>

              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 p-4 space-y-3">
                <h3 className="font-display text-sm font-semibold">Batch File Renamer (Downloads ZIP)</h3>
                <div className="grid grid-cols-2 gap-2 text-xs">
                  <input type="text" value={renamePrefix} onChange={(e) => setRenamePrefix(e.target.value)} placeholder="Prefix" className="rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5" />
                  <input type="text" value={renameSuffix} onChange={(e) => setRenameSuffix(e.target.value)} placeholder="Suffix" className="rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5" />
                  <input type="text" value={renameFind} onChange={(e) => setRenameFind(e.target.value)} placeholder="Find text" className="rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5" />
                  <input type="text" value={renameReplace} onChange={(e) => setRenameReplace(e.target.value)} placeholder="Replace with" className="rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5" />
                </div>
                <button
                  type="button"
                  onClick={handleBatchRenameZip}
                  className="inline-flex items-center gap-2 rounded-lg bg-slate-900 dark:bg-blue-600 px-4 py-2 text-xs font-semibold text-white cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" /> Download Renamed ZIP
                </button>
              </div>
            </div>
          )}

          {inspectedRows.length > 0 && (
            <div className="space-y-3">
              {inspectedRows.map((row) => (
                <div key={row.name + row.size} className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 p-4 space-y-2 text-xs font-mono">
                  <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-100 dark:border-slate-800">
                    <span className="font-sans text-sm font-semibold text-slate-950 dark:text-white">{row.name}</span>
                    <span className="text-slate-500">{formatBytes(row.size)} ({row.size.toLocaleString()} bytes) · {row.detectedType}</span>
                  </div>
                  <p className="text-slate-600 dark:text-slate-400">Magic Header: {row.magicHex} {row.extensionMatches ? '· Extension matches signature' : '· WARNING: Extension mismatch'}</p>
                  <p className="break-all text-slate-700 dark:text-slate-300">SHA-256: {row.sha256}</p>
                  <p className="break-all text-slate-500">SHA-1:   {row.sha1}</p>
                  <p className="break-all text-slate-500">SHA-512: {row.sha512}</p>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* TAB 3: QR CODE & BARCODE STUDIO */}
      {tab === 'codes' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-5 space-y-4">
            <h3 className="font-display text-base font-semibold flex items-center gap-2">
              <QrCode className="w-4 h-4 text-blue-600" /> QR Code Generator & Reader
            </h3>
            <input
              type="text"
              value={qrInput}
              onChange={(e) => setQrInput(e.target.value)}
              placeholder="Enter URL, Wi-Fi config, or text..."
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
            />
            <div className="grid grid-cols-3 gap-3 text-xs">
              <label>Size ({qrSize}px)
                <input type="range" min={140} max={512} value={qrSize} onChange={(e) => setQrSize(Number(e.target.value))} className="w-full accent-blue-700" />
              </label>
              <label>Foreground
                <input type="color" value={qrFg} onChange={(e) => setQrFg(e.target.value)} className="block h-8 w-full rounded border border-slate-300 mt-1" />
              </label>
              <label>Background
                <input type="color" value={qrBg} onChange={(e) => setQrBg(e.target.value)} className="block h-8 w-full rounded border border-slate-300 mt-1" />
              </label>
            </div>
            {qrDataUrl && (
              <div className="flex flex-col items-center gap-3 p-4 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                <img src={qrDataUrl} alt="Generated QR Code" className="rounded shadow-xs" />
                <a
                  href={qrDataUrl}
                  download="documaster_qr.png"
                  className="inline-flex items-center gap-1.5 rounded-lg bg-blue-700 hover:bg-blue-800 px-4 py-2 text-xs font-semibold text-white"
                >
                  <Download className="w-3.5 h-3.5" /> Download QR PNG
                </a>
              </div>
            )}

            <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-2">
              <p className="text-xs font-semibold text-slate-700 dark:text-slate-300">Read QR Code from Image</p>
              <input
                type="file"
                accept="image/*"
                onChange={(e) => void handleReadQrImage(e.target.files?.[0])}
                className="block w-full text-xs text-slate-500 file:mr-3 file:rounded-lg file:border-0 file:bg-slate-900 file:px-3 file:py-1.5 file:text-xs file:font-medium file:text-white cursor-pointer"
              />
              {qrDecoded && (
                <div className="rounded-lg border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/70 dark:bg-emerald-950/30 p-3 text-xs font-mono break-all text-emerald-900 dark:text-emerald-200">
                  Decoded QR: {qrDecoded}
                </div>
              )}
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-5 space-y-4">
            <h3 className="font-display text-base font-semibold">Barcode Generator</h3>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <input
                type="text"
                value={barcodeValue}
                onChange={(e) => setBarcodeValue(e.target.value)}
                className="sm:col-span-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono"
              />
              <select
                value={barcodeFormat}
                onChange={(e) => setBarcodeFormat(e.target.value as typeof barcodeFormat)}
                className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
              >
                <option value="CODE128">CODE128</option>
                <option value="EAN13">EAN13</option>
                <option value="CODE39">CODE39</option>
                <option value="ITF14">ITF14</option>
              </select>
            </div>
            <div className="p-6 rounded-xl bg-white border border-slate-200 flex flex-col items-center gap-4">
              <svg ref={barcodeSvgRef} className="max-w-full" />
              <button
                type="button"
                onClick={() => {
                  if (!barcodeSvgRef.current) return;
                  const svgText = new XMLSerializer().serializeToString(barcodeSvgRef.current);
                  downloadBlob(new Blob([svgText], { type: 'image/svg+xml' }), `barcode_${barcodeValue}.svg`);
                }}
                className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" /> Download Barcode SVG
              </button>
            </div>
          </div>
        </div>
      )}

      {/* TAB 4: BASE64, JSON, XML, CSV, MARKDOWN, DIFF & TEXT TOOLS */}
      {tab === 'devtext' && (
        <div className="space-y-4">
          <div className="flex flex-wrap gap-2">
            {(
              [
                ['json', 'JSON Format & Validate'],
                ['xml', 'XML Format & Validate'],
                ['base64', 'Base64 Encode / Decode'],
                ['csv', 'CSV Viewer'],
                ['markdown', 'Markdown Editor & Export'],
                ['texttools', 'Case, Dedupe & Counters'],
                ['diff', 'Text Comparison (Diff)'],
              ] as const
            ).map(([m, label]) => (
              <button
                key={m}
                type="button"
                onClick={() => {
                  setDevMode(m);
                  setDevOutput('');
                  setDevStatus(null);
                }}
                className={`rounded-lg px-3 py-1.5 text-xs font-semibold cursor-pointer ${
                  devMode === m
                    ? 'bg-slate-900 dark:bg-blue-600 text-white'
                    : 'bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className={`grid grid-cols-1 ${devMode === 'diff' ? 'lg:grid-cols-2' : 'lg:grid-cols-2'} gap-4`}>
            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs text-slate-500 font-mono tabular-nums">
                <span>{devMode === 'diff' ? 'Original Text (A)' : 'Input'}</span>
                <span>{wordCount} words · {charCount} chars · {lineCount} lines</span>
              </div>
              <textarea
                rows={12}
                value={textA}
                onChange={(e) => setTextA(e.target.value)}
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 p-3.5 text-xs font-mono"
              />
            </div>

            {devMode === 'diff' ? (
              <div className="space-y-2">
                <div className="text-xs text-slate-500 font-mono">Modified Text (B)</div>
                <textarea
                  rows={12}
                  value={textB}
                  onChange={(e) => setTextB(e.target.value)}
                  placeholder="Paste second text version to compare..."
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 p-3.5 text-xs font-mono"
                />
              </div>
            ) : (
              <div className="space-y-2">
                <div className="flex items-center justify-between text-xs text-slate-500">
                  <span>{devMode === 'csv' ? 'Interactive Table Preview' : 'Output'}</span>
                  {devOutput && (
                    <button
                      type="button"
                      onClick={async () => {
                        await navigator.clipboard.writeText(devOutput);
                        setCopied(true);
                        setTimeout(() => setCopied(false), 1800);
                      }}
                      className="inline-flex items-center gap-1 text-blue-700 dark:text-blue-400 font-medium cursor-pointer"
                    >
                      {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                      {copied ? 'Copied' : 'Copy'}
                    </button>
                  )}
                </div>

                {devMode === 'csv' && csvTable.length > 0 ? (
                  <div className="rounded-xl border border-slate-200 dark:border-slate-800 overflow-auto max-h-72">
                    <table className="w-full text-xs text-left font-mono">
                      <thead className="bg-slate-50 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800">
                        <tr>
                          {csvTable[0].map((h, i) => (
                            <th key={i} className="px-3 py-2 font-semibold">{h}</th>
                          ))}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                        {csvTable.slice(1).map((r, ri) => (
                          <tr key={ri}>
                            {r.map((c, ci) => <td key={ci} className="px-3 py-1.5">{c}</td>)}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <textarea
                    rows={12}
                    readOnly
                    value={devOutput}
                    placeholder="Processed output appears here..."
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 p-3.5 text-xs font-mono"
                  />
                )}
              </div>
            )}
          </div>

          {/* Action buttons per dev mode */}
          <div className="flex flex-wrap items-center gap-2">
            {devMode === 'json' && (
              <>
                <button type="button" onClick={() => void runDevAction('format')} className="rounded-lg bg-blue-700 hover:bg-blue-800 px-4 py-2 text-xs font-semibold text-white cursor-pointer">Format & Validate JSON</button>
                <button type="button" onClick={() => void runDevAction('minify')} className="rounded-lg border border-slate-300 dark:border-slate-700 px-4 py-2 text-xs font-medium cursor-pointer">Minify JSON</button>
              </>
            )}
            {devMode === 'xml' && (
              <button type="button" onClick={() => void runDevAction()} className="rounded-lg bg-blue-700 hover:bg-blue-800 px-4 py-2 text-xs font-semibold text-white cursor-pointer">Format & Validate XML</button>
            )}
            {devMode === 'base64' && (
              <>
                <button type="button" onClick={() => void runDevAction('encode')} className="rounded-lg bg-blue-700 hover:bg-blue-800 px-4 py-2 text-xs font-semibold text-white cursor-pointer">Encode to Base64</button>
                <button type="button" onClick={() => void runDevAction('decode')} className="rounded-lg border border-slate-300 dark:border-slate-700 px-4 py-2 text-xs font-medium cursor-pointer">Decode from Base64</button>
              </>
            )}
            {devMode === 'csv' && (
              <button type="button" onClick={() => void runDevAction()} className="rounded-lg bg-blue-700 hover:bg-blue-800 px-4 py-2 text-xs font-semibold text-white cursor-pointer">Render CSV Table</button>
            )}
            {devMode === 'markdown' && (
              <>
                <button type="button" onClick={() => void runDevAction('html')} className="rounded-lg bg-blue-700 hover:bg-blue-800 px-4 py-2 text-xs font-semibold text-white cursor-pointer">Compile to HTML</button>
                <button type="button" onClick={() => void runDevAction('pdf')} className="rounded-lg border border-slate-300 dark:border-slate-700 px-4 py-2 text-xs font-medium cursor-pointer">Export as PDF</button>
              </>
            )}
            {devMode === 'texttools' && (
              <>
                <button type="button" onClick={() => void runDevAction('upper')} className="rounded-lg bg-slate-900 dark:bg-blue-600 px-3 py-1.5 text-xs font-medium text-white cursor-pointer">UPPERCASE</button>
                <button type="button" onClick={() => void runDevAction('lower')} className="rounded-lg bg-slate-900 dark:bg-blue-600 px-3 py-1.5 text-xs font-medium text-white cursor-pointer">lowercase</button>
                <button type="button" onClick={() => void runDevAction('title')} className="rounded-lg bg-slate-900 dark:bg-blue-600 px-3 py-1.5 text-xs font-medium text-white cursor-pointer">Title Case</button>
                <button type="button" onClick={() => void runDevAction('camel')} className="rounded-lg bg-slate-900 dark:bg-blue-600 px-3 py-1.5 text-xs font-medium text-white cursor-pointer">camelCase</button>
                <button type="button" onClick={() => void runDevAction('snake')} className="rounded-lg bg-slate-900 dark:bg-blue-600 px-3 py-1.5 text-xs font-medium text-white cursor-pointer">snake_case</button>
                <button type="button" onClick={() => void runDevAction('dedupe')} className="rounded-lg bg-blue-700 px-3 py-1.5 text-xs font-semibold text-white cursor-pointer">Remove Duplicate Lines</button>
              </>
            )}
            {devStatus && (
              <span className={`text-xs font-medium ml-2 ${devStatus.ok ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-600'}`}>
                {devStatus.msg}
              </span>
            )}
          </div>

          {devMode === 'diff' && (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 p-4 font-mono text-xs space-y-0.5 max-h-80 overflow-y-auto">
              {diffLines(textA, textB).map((part, i) => (
                <pre
                  key={i}
                  className={`whitespace-pre-wrap px-2 py-0.5 rounded ${
                    part.added
                      ? 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-900 dark:text-emerald-200'
                      : part.removed
                      ? 'bg-rose-50 dark:bg-rose-950/50 text-rose-900 dark:text-rose-200 line-through'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  {part.value}
                </pre>
              ))}
            </div>
          )}
        </div>
      )}

      {error && (
        <div role="alert" className="rounded-xl border border-rose-200 dark:border-rose-900/60 bg-rose-50 dark:bg-rose-950/40 p-4 flex items-start gap-3 text-sm text-rose-800 dark:text-rose-200">
          <AlertCircle className="w-5 h-5 text-rose-600 shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      )}
    </div>
  );
};
