import React, { useEffect, useRef, useState } from 'react';
import { PenTool, Trash2, Type, Upload, X } from 'lucide-react';

interface SignatureStudioModalProps {
  open: boolean;
  savedSignatures: string[];
  onClose: () => void;
  onSelectSignature: (dataUrl: string) => void;
  onDeleteSaved?: (idx: number) => void;
}

const INK_COLORS = [
  { label: 'Ink Black', hex: '#0F172A' },
  { label: 'Executive Navy', hex: '#1E3A8A' },
  { label: 'Ballpoint Blue', hex: '#1D4ED8' },
];

const TYPE_STYLES = [
  { id: 'georgia', label: 'Classic Serif', font: 'italic 44px Georgia, "Times New Roman", serif' },
  { id: 'brush', label: 'Calligraphy', font: 'italic 46px "Brush Script MT", "Segoe Script", cursive' },
  { id: 'palatino', label: 'Editorial', font: 'italic 40px "Palatino Linotype", Georgia, serif' },
  { id: 'mono', label: 'Initials / Block', font: '600 34px "JetBrains Mono", monospace' },
];

export const SignatureStudioModal: React.FC<SignatureStudioModalProps> = ({
  open,
  savedSignatures,
  onClose,
  onSelectSignature,
  onDeleteSaved,
}) => {
  const [tab, setTab] = useState<'draw' | 'type' | 'upload'>('draw');
  const [inkColor, setInkColor] = useState('#0F172A');
  const [strokeWidth, setStrokeWidth] = useState(2.6);
  const [typedName, setTypedName] = useState('');
  const [selectedStyle, setSelectedStyle] = useState(TYPE_STYLES[0].id);
  const [uploadedPreview, setUploadedPreview] = useState<string | null>(null);
  const [removeWhiteBg, setRemoveWhiteBg] = useState(true);
  const [hasDrawn, setHasDrawn] = useState(false);

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const drawingRef = useRef(false);
  const lastPtRef = useRef<{ x: number; y: number } | null>(null);
  const uploadInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    setHasDrawn(false);
  }, [open]);

  if (!open) return null;

  const getCanvasPoint = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const c = canvasRef.current!;
    const rect = c.getBoundingClientRect();
    return {
      x: ((e.clientX - rect.left) / rect.width) * c.width,
      y: ((e.clientY - rect.top) / rect.height) * c.height,
    };
  };

  const startDraw = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const c = canvasRef.current;
    if (!c) return;
    c.setPointerCapture(e.pointerId);
    const pt = getCanvasPoint(e);
    drawingRef.current = true;
    lastPtRef.current = pt;
    setHasDrawn(true);
  };

  const moveDraw = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!drawingRef.current || !canvasRef.current || !lastPtRef.current) return;
    const ctx = canvasRef.current.getContext('2d')!;
    const pt = getCanvasPoint(e);
    ctx.strokeStyle = inkColor;
    ctx.lineWidth = strokeWidth;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(lastPtRef.current.x, lastPtRef.current.y);
    ctx.lineTo(pt.x, pt.y);
    ctx.stroke();
    lastPtRef.current = pt;
  };

  const endDraw = () => {
    drawingRef.current = false;
    lastPtRef.current = null;
  };

  const clearPad = () => {
    const c = canvasRef.current;
    if (!c) return;
    c.getContext('2d')?.clearRect(0, 0, c.width, c.height);
    setHasDrawn(false);
  };

  const handleFileUpload = (file: File | undefined) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const c = document.createElement('canvas');
        const maxW = 560;
        const scale = Math.min(1, maxW / img.width);
        c.width = Math.max(1, Math.round(img.width * scale));
        c.height = Math.max(1, Math.round(img.height * scale));
        const ctx = c.getContext('2d')!;
        ctx.drawImage(img, 0, 0, c.width, c.height);
        if (removeWhiteBg) {
          const imgData = ctx.getImageData(0, 0, c.width, c.height);
          const d = imgData.data;
          for (let i = 0; i < d.length; i += 4) {
            if (d[i] > 230 && d[i + 1] > 230 && d[i + 2] > 230) {
              d[i + 3] = 0;
            }
          }
          ctx.putImageData(imgData, 0, 0);
        }
        setUploadedPreview(c.toDataURL('image/png'));
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  };

  const handleCommit = () => {
    if (tab === 'draw') {
      const c = canvasRef.current;
      if (!c || !hasDrawn) return;
      onSelectSignature(c.toDataURL('image/png'));
      onClose();
      return;
    }

    if (tab === 'type') {
      const text = typedName.trim();
      if (!text) return;
      const styleObj = TYPE_STYLES.find((s) => s.id === selectedStyle) || TYPE_STYLES[0];
      const c = document.createElement('canvas');
      c.width = 560;
      c.height = 150;
      const ctx = c.getContext('2d')!;
      ctx.font = styleObj.font;
      ctx.fillStyle = inkColor;
      ctx.textBaseline = 'middle';
      ctx.fillText(text, 24, 78);
      onSelectSignature(c.toDataURL('image/png'));
      onClose();
      return;
    }

    if (tab === 'upload' && uploadedPreview) {
      onSelectSignature(uploadedPreview);
      onClose();
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/65 p-4 backdrop-blur-xs">
      <div className="w-full max-w-xl rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200 dark:border-slate-800">
          <div>
            <h3 className="font-display text-base font-semibold text-slate-950 dark:text-white">
              Signature Studio
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Draw, type, or upload a transparent signature to place anywhere on your document.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close signature studio"
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Mode Tabs */}
        <div className="px-5 pt-4">
          <div className="grid grid-cols-3 gap-1 rounded-lg bg-slate-100 dark:bg-slate-800 p-1">
            {[
              { id: 'draw' as const, label: 'Draw', icon: PenTool },
              { id: 'type' as const, label: 'Type', icon: Type },
              { id: 'upload' as const, label: 'Upload Image', icon: Upload },
            ].map((item) => {
              const Icon = item.icon;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setTab(item.id)}
                  className={`inline-flex items-center justify-center gap-1.5 rounded-md py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
                    tab === item.id
                      ? 'bg-white dark:bg-slate-900 text-slate-950 dark:text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  {item.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Tab Content */}
        <div className="p-5 space-y-4">
          {/* Ink Controls for Draw & Type */}
          {tab !== 'upload' && (
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <span className="text-xs text-slate-500 dark:text-slate-400">Ink:</span>
                {INK_COLORS.map((c) => (
                  <button
                    key={c.hex}
                    type="button"
                    title={c.label}
                    onClick={() => setInkColor(c.hex)}
                    style={{ backgroundColor: c.hex }}
                    className={`w-6 h-6 rounded-full cursor-pointer transition-transform ${
                      inkColor === c.hex ? 'ring-2 ring-offset-2 ring-blue-600 dark:ring-offset-slate-900 scale-105' : ''
                    }`}
                  />
                ))}
              </div>
              {tab === 'draw' && (
                <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                  <span>Pen:</span>
                  {[
                    { label: 'Fine', v: 1.8 },
                    { label: 'Medium', v: 2.8 },
                    { label: 'Bold', v: 4.2 },
                  ].map((w) => (
                    <button
                      key={w.label}
                      type="button"
                      onClick={() => setStrokeWidth(w.v)}
                      className={`px-2 py-1 rounded text-xs cursor-pointer ${
                        strokeWidth === w.v
                          ? 'bg-slate-900 dark:bg-blue-600 text-white'
                          : 'border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300'
                      }`}
                    >
                      {w.label}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {tab === 'draw' && (
            <div className="space-y-2">
              <div className="relative rounded-xl border border-slate-300 dark:border-slate-700 bg-white overflow-hidden">
                <canvas
                  ref={canvasRef}
                  width={540}
                  height={160}
                  onPointerDown={startDraw}
                  onPointerMove={moveDraw}
                  onPointerUp={endDraw}
                  onPointerLeave={endDraw}
                  className="w-full h-40 touch-none cursor-crosshair block"
                />
                <div className="pointer-events-none absolute inset-x-6 bottom-6 border-b border-dashed border-slate-300" />
                {!hasDrawn && (
                  <span className="pointer-events-none absolute inset-0 flex items-center justify-center text-xs text-slate-400">
                    Sign smoothly with mouse, trackpad, or stylus
                  </span>
                )}
              </div>
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={clearPad}
                  className="text-xs text-slate-500 hover:text-slate-900 dark:hover:text-white hover:underline cursor-pointer"
                >
                  Clear Pad
                </button>
              </div>
            </div>
          )}

          {tab === 'type' && (
            <div className="space-y-3">
              <input
                type="text"
                value={typedName}
                onChange={(e) => setTypedName(e.target.value)}
                placeholder="Type your full name..."
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2 text-sm text-slate-950 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {TYPE_STYLES.map((st) => (
                  <button
                    key={st.id}
                    type="button"
                    onClick={() => setSelectedStyle(st.id)}
                    className={`rounded-xl border p-3 text-left bg-white transition-colors cursor-pointer ${
                      selectedStyle === st.id
                        ? 'border-blue-600 ring-1 ring-blue-600'
                        : 'border-slate-200 hover:border-slate-300'
                    }`}
                  >
                    <p className="text-[10px] font-medium text-slate-400">{st.label}</p>
                    <p
                      className="mt-1 truncate leading-tight"
                      style={{ font: st.font.replace(/\d+px/, '26px'), color: inkColor }}
                    >
                      {typedName.trim() || 'Alex Rivera'}
                    </p>
                  </button>
                ))}
              </div>
            </div>
          )}

          {tab === 'upload' && (
            <div className="space-y-3">
              <input
                ref={uploadInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                className="hidden"
                onChange={(e) => handleFileUpload(e.target.files?.[0])}
              />
              <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={removeWhiteBg}
                  onChange={(e) => setRemoveWhiteBg(e.target.checked)}
                  className="accent-blue-700"
                />
                Automatically make white paper background transparent
              </label>
              <button
                type="button"
                onClick={() => uploadInputRef.current?.click()}
                className="w-full rounded-xl border-2 border-dashed border-slate-300 dark:border-slate-700 p-6 text-center hover:border-blue-500 transition-colors cursor-pointer"
              >
                {uploadedPreview ? (
                  <img
                    src={uploadedPreview}
                    alt="Uploaded signature preview"
                    className="max-h-24 mx-auto object-contain"
                  />
                ) : (
                  <span className="text-xs text-slate-500 dark:text-slate-400">
                    Click to select a PNG, JPG, or WebP signature scan
                  </span>
                )}
              </button>
            </div>
          )}

          {/* Session Saved Signatures */}
          {savedSignatures.length > 0 && (
            <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-2">
              <p className="text-xs font-medium text-slate-600 dark:text-slate-400">
                Saved in this session (click to place)
              </p>
              <div className="flex flex-wrap gap-2">
                {savedSignatures.map((sig, i) => (
                  <div
                    key={i}
                    className="group relative rounded-lg border border-slate-200 dark:border-slate-700 bg-white px-2.5 py-1.5 flex items-center gap-2"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        onSelectSignature(sig);
                        onClose();
                      }}
                      className="cursor-pointer"
                    >
                      <img src={sig} alt={`Saved signature ${i + 1}`} className="h-7 object-contain" />
                    </button>
                    {onDeleteSaved && (
                      <button
                        type="button"
                        onClick={() => onDeleteSaved(i)}
                        aria-label="Delete saved signature"
                        className="text-slate-400 hover:text-rose-600 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Footer Actions */}
        <div className="flex items-center justify-end gap-2.5 px-5 py-3.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-slate-300 dark:border-slate-700 px-4 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handleCommit}
            disabled={
              (tab === 'draw' && !hasDrawn) ||
              (tab === 'type' && !typedName.trim()) ||
              (tab === 'upload' && !uploadedPreview)
            }
            className="rounded-lg bg-blue-700 hover:bg-blue-800 disabled:opacity-40 px-4 py-2 text-xs font-semibold text-white cursor-pointer"
          >
            Apply Signature &amp; Place on Page
          </button>
        </div>
      </div>
    </div>
  );
};
