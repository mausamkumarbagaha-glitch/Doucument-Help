import React, { useEffect, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, FileText, Trash2, UploadCloud, X } from 'lucide-react';
import { formatBytes } from '../utils/fileUtils';

interface UniversalUploaderProps {
  accept: string;
  acceptLabel: string;
  multiple?: boolean;
  files: File[];
  onFilesChange: (files: File[]) => void;
  maxSizeMb?: number;
  allowReorder?: boolean;
  compact?: boolean;
  helperText?: string;
}

export const UniversalUploader: React.FC<UniversalUploaderProps> = ({
  accept,
  acceptLabel,
  multiple = false,
  files,
  onFilesChange,
  maxSizeMb = 60,
  allowReorder = false,
  compact = false,
  helperText,
}) => {
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [previews, setPreviews] = useState<Record<string, string>>({});

  useEffect(() => {
    const urls: Record<string, string> = {};
    for (const f of files) {
      if (f.type.startsWith('image/')) {
        urls[`${f.name}-${f.size}-${f.lastModified}`] = URL.createObjectURL(f);
      }
    }
    setPreviews(urls);
    return () => {
      Object.values(urls).forEach((u) => URL.revokeObjectURL(u));
    };
  }, [files]);

  const handleIncoming = (list: FileList | null) => {
    if (!list || list.length === 0) return;
    setValidationError(null);
    const maxBytes = maxSizeMb * 1024 * 1024;
    const accepted: File[] = [];
    const errors: string[] = [];

    for (const file of Array.from(list)) {
      if (file.size === 0) {
        errors.push(`"${file.name}" is empty (0 bytes) and was skipped.`);
        continue;
      }
      if (file.size > maxBytes) {
        errors.push(`"${file.name}" exceeds the ${maxSizeMb} MB limit.`);
        continue;
      }
      accepted.push(file);
    }

    if (errors.length > 0) {
      setValidationError(errors.join(' '));
    }

    if (accepted.length > 0) {
      if (multiple) {
        onFilesChange([...files, ...accepted]);
      } else {
        onFilesChange([accepted[0]]);
      }
    }
    if (inputRef.current) inputRef.current.value = '';
  };

  const removeAt = (idx: number) => {
    onFilesChange(files.filter((_, i) => i !== idx));
  };

  const moveItem = (idx: number, delta: -1 | 1) => {
    const target = idx + delta;
    if (target < 0 || target >= files.length) return;
    const copy = [...files];
    const [item] = copy.splice(idx, 1);
    copy.splice(target, 0, item);
    onFilesChange(copy);
  };

  const totalSize = files.reduce((s, f) => s + f.size, 0);

  return (
    <div className="space-y-4">
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          handleIncoming(e.dataTransfer.files);
        }}
        onClick={() => inputRef.current?.click()}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            inputRef.current?.click();
          }
        }}
        className={`relative rounded-xl border-2 border-dashed transition-colors cursor-pointer text-center ${
          compact ? 'p-6' : 'p-8 sm:p-10'
        } ${
          dragging
            ? 'border-blue-600 bg-blue-50/70 dark:bg-blue-950/30'
            : 'border-slate-300 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-900/60 hover:border-blue-500 hover:bg-blue-50/30 dark:hover:bg-slate-900'
        }`}
      >
        <input
          ref={inputRef}
          type="file"
          accept={accept || undefined}
          multiple={multiple}
          onChange={(e) => handleIncoming(e.target.files)}
          className="hidden"
        />
        <div className="mx-auto inline-flex items-center justify-center w-12 h-12 rounded-xl bg-blue-600/10 dark:bg-blue-500/15 text-blue-700 dark:text-blue-400">
          <UploadCloud className="w-6 h-6" />
        </div>
        <p className="mt-3 font-display text-base font-semibold text-slate-900 dark:text-white">
          {multiple ? 'Drop files here or click to browse' : 'Drop your file here or click to browse'}
        </p>
        <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
          Supported: {acceptLabel} · Max {maxSizeMb} MB per file
        </p>
        {helperText && (
          <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">{helperText}</p>
        )}
        <div className="mt-4">
          <span className="inline-flex items-center gap-2 rounded-lg bg-blue-700 hover:bg-blue-800 px-4 py-2 text-sm font-medium text-white transition-colors">
            Browse Files
          </span>
        </div>
      </div>

      {validationError && (
        <div
          role="alert"
          className="rounded-lg border border-rose-200 dark:border-rose-900/60 bg-rose-50 dark:bg-rose-950/40 px-4 py-3 text-sm text-rose-800 dark:text-rose-200 flex items-start justify-between gap-3"
        >
          <span>{validationError}</span>
          <button
            type="button"
            onClick={() => setValidationError(null)}
            aria-label="Dismiss error"
            className="text-rose-600 dark:text-rose-400 hover:text-rose-900 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {files.length > 0 && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
          <div className="flex items-center justify-between px-4 py-2.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/80 text-xs text-slate-600 dark:text-slate-400">
            <span className="font-medium tabular-nums">
              {files.length} {files.length === 1 ? 'file' : 'files'} selected · {formatBytes(totalSize)}
            </span>
            <button
              type="button"
              onClick={() => onFilesChange([])}
              className="inline-flex items-center gap-1 text-rose-600 dark:text-rose-400 hover:underline font-medium cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Clear all
            </button>
          </div>

          <ul className="divide-y divide-slate-100 dark:divide-slate-800 max-h-72 overflow-y-auto">
            {files.map((file, idx) => {
              const key = `${file.name}-${file.size}-${file.lastModified}`;
              const thumb = previews[key];
              return (
                <li
                  key={`${key}-${idx}`}
                  className="flex items-center justify-between gap-3 px-4 py-2.5 hover:bg-slate-50 dark:hover:bg-slate-800/40"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    {thumb ? (
                      <img
                        src={thumb}
                        alt={file.name}
                        className="w-10 h-10 rounded-md object-cover border border-slate-200 dark:border-slate-700 shrink-0"
                      />
                    ) : (
                      <div className="w-10 h-10 rounded-md bg-slate-100 dark:bg-slate-800 flex items-center justify-center text-slate-500 shrink-0">
                        <FileText className="w-5 h-5" />
                      </div>
                    )}
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                        {file.name}
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                        {formatBytes(file.size)} · {file.type || 'Unknown MIME'}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-1 shrink-0">
                    {allowReorder && files.length > 1 && (
                      <>
                        <button
                          type="button"
                          disabled={idx === 0}
                          onClick={() => moveItem(idx, -1)}
                          aria-label="Move up"
                          className="p-1.5 rounded-md text-slate-500 hover:bg-slate-200/70 dark:hover:bg-slate-700 disabled:opacity-30 cursor-pointer"
                        >
                          <ArrowUp className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={idx === files.length - 1}
                          onClick={() => moveItem(idx, 1)}
                          aria-label="Move down"
                          className="p-1.5 rounded-md text-slate-500 hover:bg-slate-200/70 dark:hover:bg-slate-700 disabled:opacity-30 cursor-pointer"
                        >
                          <ArrowDown className="w-3.5 h-3.5" />
                        </button>
                      </>
                    )}
                    <button
                      type="button"
                      onClick={() => removeAt(idx)}
                      aria-label={`Remove ${file.name}`}
                      className="p-1.5 rounded-md text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/50 cursor-pointer"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </div>
  );
};
