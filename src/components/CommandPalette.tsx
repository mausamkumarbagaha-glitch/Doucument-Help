import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, Moon, Search, Sparkles, Sun, X } from 'lucide-react';
import { getCategoryById, TOOLS_REGISTRY } from '../config/toolsRegistry';
import { usePlatform } from '../context/PlatformContext';
import { ToolIcon } from './ToolIcon';

interface CommandPaletteProps {
  open: boolean;
  onClose: () => void;
}

export const CommandPalette: React.FC<CommandPaletteProps> = ({ open, onClose }) => {
  const { navigate, theme, toggleTheme, siteConfig } = usePlatform();
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) {
      setQuery('');
      setActiveIndex(0);
      setTimeout(() => inputRef.current?.focus(), 10);
    }
  }, [open]);

  const enabledTools = useMemo(
    () => TOOLS_REGISTRY.filter((t) => siteConfig.toolOverrides[t.id]?.enabled !== false),
    [siteConfig.toolOverrides]
  );

  const results = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) {
      // Show top AI & Popular tools by default
      return enabledTools.filter((t) => t.category === 'ai' || t.popular).slice(0, 12);
    }
    return enabledTools
      .filter((t) => {
        const name = (siteConfig.toolOverrides[t.id]?.name || t.name).toLowerCase();
        const desc = (siteConfig.toolOverrides[t.id]?.description || t.shortDescription).toLowerCase();
        return (
          name.includes(q) ||
          desc.includes(q) ||
          t.keywords.some((k) => k.toLowerCase().includes(q)) ||
          t.acceptLabel.toLowerCase().includes(q)
        );
      })
      .slice(0, 14);
  }, [enabledTools, query, siteConfig.toolOverrides]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        setActiveIndex((i) => Math.min(results.length - 1, i + 1));
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setActiveIndex((i) => Math.max(0, i - 1));
      } else if (e.key === 'Enter' && results[activeIndex]) {
        e.preventDefault();
        navigate(`/tools/${results[activeIndex].id}`);
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, results, activeIndex, navigate, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-slate-950/60 backdrop-blur-xs px-4 pt-16 sm:pt-24"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Quick command palette"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-2xl rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xl overflow-hidden"
      >
        <div className="flex items-center gap-3 px-4 py-3.5 border-b border-slate-200 dark:border-slate-800">
          <Search className="w-4 h-4 text-slate-400 shrink-0" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Jump to any PDF, Image, Office, OCR, or Free AI tool..."
            className="flex-1 bg-transparent text-sm text-slate-950 dark:text-white placeholder:text-slate-400 focus:outline-none"
          />
          <button
            type="button"
            onClick={onClose}
            aria-label="Close quick palette"
            className="p-1 text-slate-400 hover:text-slate-800 dark:hover:text-white cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="max-h-[420px] overflow-y-auto p-2 space-y-1">
          {results.length === 0 ? (
            <p className="py-10 text-center text-xs text-slate-500 dark:text-slate-400">
              No matching tools found for &ldquo;{query}&rdquo;.
            </p>
          ) : (
            results.map((tool, idx) => {
              const cat = getCategoryById(tool.category);
              const isSelected = idx === activeIndex;
              return (
                <button
                  key={tool.id}
                  type="button"
                  onMouseEnter={() => setActiveIndex(idx)}
                  onClick={() => {
                    navigate(`/tools/${tool.id}`);
                    onClose();
                  }}
                  className={`w-full flex items-center justify-between gap-3 rounded-xl px-3 py-2.5 text-left transition-colors cursor-pointer ${
                    isSelected
                      ? 'bg-blue-50 dark:bg-blue-950/50 text-slate-950 dark:text-white'
                      : 'text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800/70'
                  }`}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div
                      className={`w-8 h-8 rounded-lg bg-slate-100 dark:bg-slate-800 flex items-center justify-center shrink-0 ${
                        cat?.accentClass || 'text-blue-700'
                      }`}
                    >
                      <ToolIcon name={tool.iconName} className="w-4 h-4" />
                    </div>
                    <div className="min-w-0">
                      <p className="text-sm font-semibold truncate text-slate-950 dark:text-white">
                        {siteConfig.toolOverrides[tool.id]?.name || tool.name}
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                        {cat?.shortLabel} · {tool.shortDescription}
                      </p>
                    </div>
                  </div>
                  <ArrowRight className="w-4 h-4 text-slate-400 shrink-0" />
                </button>
              );
            })
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 text-[11px] text-slate-500 dark:text-slate-400">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => {
                toggleTheme();
                onClose();
              }}
              className="inline-flex items-center gap-1.5 font-medium text-slate-700 dark:text-slate-300 hover:text-blue-700 dark:hover:text-blue-400 cursor-pointer"
            >
              {theme === 'dark' ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
              Toggle {theme === 'dark' ? 'Light' : 'Dark'} Theme
            </button>
            <button
              type="button"
              onClick={() => {
                navigate('/tools/ai-assistant');
                onClose();
              }}
              className="inline-flex items-center gap-1.5 font-medium text-blue-700 dark:text-blue-400 hover:underline cursor-pointer"
            >
              <Sparkles className="w-3.5 h-3.5" />
              Open Free AI Studio
            </button>
          </div>
          <span className="font-mono">↑↓ Navigate · Enter Open · Esc Close</span>
        </div>
      </div>
    </div>
  );
};
