import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  ChevronDown,
  FileUp,
  Lock,
  Search,
  Server,
  ShieldCheck,
  Sparkles,
  Upload,
} from 'lucide-react';
import { PWAInstallButton } from '../components/PWAWidgets';
import { ToolCard } from '../components/ToolCard';
import { TOOL_CATEGORIES, TOOLS_REGISTRY } from '../config/toolsRegistry';
import { usePlatform } from '../context/PlatformContext';
import type { ToolCategoryId, ToolDefinition } from '../types/platform';
import { formatFileSize } from '../utils/fileUtils';

function detectRecommendedTools(files: File[]): ToolDefinition[] {
  if (!files.length) return [];
  const exts = files.map((f) => f.name.split('.').pop()?.toLowerCase() || '');
  const hasPdf = exts.some((e) => e === 'pdf');
  const hasImg = exts.some((e) =>
    ['jpg', 'jpeg', 'png', 'webp', 'bmp', 'gif', 'tif', 'tiff', 'avif', 'heic', 'svg'].includes(e)
  );
  const hasDocx = exts.some((e) => ['docx', 'doc', 'rtf'].includes(e));
  const hasExcel = exts.some((e) => ['xlsx', 'xls', 'csv'].includes(e));
  const hasPptx = exts.some((e) => ['pptx', 'ppt'].includes(e));
  const hasZip = exts.some((e) => e === 'zip');

  const ids: string[] = [];
  if (hasPdf) {
    ids.push(
      ...(files.length > 1 ? ['merge-pdf', 'compare-pdf'] : []),
      'pdf-editor',
      'compress-pdf',
      'pdf-to-word',
      'pdf-to-jpg',
      'split-pdf',
      'ai-assistant',
      'ocr-scanner',
      'protect-pdf'
    );
  }
  if (hasImg) {
    ids.push('image-to-pdf', 'image-converter', 'image-editor', 'ocr-scanner', 'image-info');
  }
  if (hasDocx) {
    ids.push('word-to-pdf', 'word-converter', 'word-utilities', 'ai-assistant');
  }
  if (hasExcel) {
    ids.push('excel-to-pdf', 'excel-converter', 'excel-studio', 'ai-assistant');
  }
  if (hasPptx) {
    ids.push('pptx-to-pdf', 'powerpoint-tools');
  }
  if (hasZip) {
    ids.push('zip-files', 'file-inspector');
  }
  if (!ids.length) {
    ids.push('file-inspector', 'zip-files', 'dev-text-tools', 'ai-assistant');
  }

  const unique = Array.from(new Set(ids));
  return unique
    .map((id) => TOOLS_REGISTRY.find((t) => t.id === id))
    .filter((t): t is ToolDefinition => Boolean(t))
    .slice(0, 6);
}

export const HomePage: React.FC = () => {
  const { navigate, siteConfig, favorites, recentTools, setPendingFiles } = usePlatform();
  const [searchQuery, setSearchQuery] = useState('');
  const [activeCategory, setActiveCategory] = useState<'all' | ToolCategoryId>('all');
  const [droppedFiles, setDroppedFiles] = useState<File[]>([]);
  const [isDragging, setIsDragging] = useState(false);
  const [openFaqId, setOpenFaqId] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    document.title = `${siteConfig.branding.appName} — ${siteConfig.branding.tagline}`;
    const metaDesc = document.querySelector('meta[name="description"]');
    if (metaDesc) {
      metaDesc.setAttribute('content', siteConfig.branding.heroSubheading);
    }
  }, [siteConfig.branding]);

  const enabledTools = useMemo(
    () => TOOLS_REGISTRY.filter((t) => siteConfig.toolOverrides[t.id]?.enabled !== false),
    [siteConfig.toolOverrides]
  );

  const popularTools = useMemo(
    () =>
      enabledTools.filter((t) => {
        const override = siteConfig.toolOverrides[t.id];
        return override?.popular !== undefined ? override.popular : Boolean(t.popular);
      }),
    [enabledTools, siteConfig.toolOverrides]
  );

  const recentToolObjects = useMemo(
    () =>
      recentTools
        .map((id) => enabledTools.find((t) => t.id === id))
        .filter((t): t is ToolDefinition => Boolean(t))
        .slice(0, 4),
    [recentTools, enabledTools]
  );

  const favoriteToolObjects = useMemo(
    () =>
      favorites
        .map((id) => enabledTools.find((t) => t.id === id))
        .filter((t): t is ToolDefinition => Boolean(t))
        .slice(0, 4),
    [favorites, enabledTools]
  );

  const filteredTools = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return enabledTools.filter((tool) => {
      if (activeCategory !== 'all' && tool.category !== activeCategory) return false;
      if (!q) return true;
      const override = siteConfig.toolOverrides[tool.id];
      const name = (override?.name || tool.name).toLowerCase();
      const desc = (override?.description || tool.shortDescription).toLowerCase();
      return (
        name.includes(q) ||
        desc.includes(q) ||
        tool.keywords.some((k) => k.toLowerCase().includes(q)) ||
        tool.acceptLabel.toLowerCase().includes(q)
      );
    });
  }, [enabledTools, activeCategory, searchQuery, siteConfig.toolOverrides]);

  const recommendedTools = useMemo(() => detectRecommendedTools(droppedFiles), [droppedFiles]);

  const handleFilesSelected = (fileList: FileList | null) => {
    if (!fileList || !fileList.length) return;
    setDroppedFiles(Array.from(fileList));
  };

  const launchToolWithFiles = (toolId: string) => {
    setPendingFiles(droppedFiles);
    navigate(`/tools/${toolId}`);
  };

  const defaultFaqs =
    siteConfig.faqs.length > 0
      ? siteConfig.faqs
      : [
          {
            id: 'faq-1',
            question: 'Are my uploaded documents kept private?',
            answer:
              'Most PDF, image, Word, Excel, PowerPoint, ZIP, and OCR tools run directly inside your browser so your files never leave your device. Tools that use server engines (Ghostscript compression/encryption, Sharp advanced formats, or Gemini AI) process files in isolated temporary directories and delete them automatically immediately after the response completes.',
          },
          {
            id: 'faq-2',
            question: 'Do I need an account to use the tools?',
            answer:
              'No. Every core document conversion, editing, OCR, and utility tool works immediately without creating an account. Optional accounts allow you to save favorites and view session history.',
          },
          {
            id: 'faq-3',
            question: 'How does PDF to Word and PDF to Excel conversion work?',
            answer:
              'PDF to Word extracts structured text and paragraph blocks into an editable DOCX document, and PDF to Excel groups coordinate-aligned text rows into XLSX columns. Complex multi-column layouts or scanned pages display a clear conversion notice and can be paired with our OCR Scanner.',
          },
          {
            id: 'faq-4',
            question: 'Can I install DocuMaster as a desktop or mobile app?',
            answer:
              'Yes. DocuMaster is a Progressive Web App (PWA) with offline support for local browser tools. Use the Install App button in your browser or on this page to add it to your desktop or home screen.',
          },
        ];

  return (
    <div className="bg-slate-50 dark:bg-slate-950">
      {/* Hero Section */}
      <section className="border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950">
        <div className="mx-auto max-w-[1280px] px-4 sm:px-6 lg:px-8 pt-12 pb-14 lg:pt-16 lg:pb-18">
          <div className="max-w-3xl mx-auto text-center">
            <h1 className="font-display text-3xl sm:text-5xl font-bold tracking-tight text-slate-950 dark:text-white leading-[1.12]">
              {siteConfig.branding.heroHeading}
            </h1>
            <p className="mt-4 text-base sm:text-lg text-slate-600 dark:text-slate-400 leading-relaxed">
              {siteConfig.branding.heroSubheading}
            </p>
          </div>

          {/* Smart Hero Dropzone & Quick Search */}
          <div className="mt-8 max-w-4xl mx-auto space-y-5">
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setIsDragging(true);
              }}
              onDragLeave={() => setIsDragging(false)}
              onDrop={(e) => {
                e.preventDefault();
                setIsDragging(false);
                handleFilesSelected(e.dataTransfer.files);
              }}
              className={`rounded-2xl border-2 border-dashed p-7 sm:p-9 text-center transition-colors ${
                isDragging
                  ? 'border-blue-600 bg-blue-50/70 dark:bg-blue-950/30'
                  : 'border-slate-300 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-900/60 hover:border-blue-500/70'
              }`}
            >
              <input
                ref={fileInputRef}
                type="file"
                multiple
                className="hidden"
                onChange={(e) => handleFilesSelected(e.target.files)}
              />

              {!droppedFiles.length ? (
                <div className="flex flex-col items-center">
                  <div className="w-12 h-12 rounded-xl bg-blue-700 text-white flex items-center justify-center shadow-xs">
                    <Upload className="w-6 h-6" />
                  </div>
                  <p className="mt-4 font-display text-lg font-semibold text-slate-950 dark:text-white">
                    Drop PDF, Word, Excel, PowerPoint, Image, or Archive files here
                  </p>
                  <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
                    Supports PDF · DOCX · XLSX · CSV · PPTX · JPG · PNG · WebP · TIFF · AVIF · ZIP
                  </p>
                  <div className="mt-5 flex flex-wrap items-center justify-center gap-3">
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="inline-flex items-center gap-2 rounded-lg bg-blue-700 hover:bg-blue-800 px-5 py-2.5 text-sm font-medium text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <FileUp className="w-4 h-4" />
                      Browse Files
                    </button>
                    <button
                      type="button"
                      onClick={() => navigate('/tools/pdf-editor')}
                      className="inline-flex items-center gap-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 px-4 py-2.5 text-sm font-medium text-slate-800 dark:text-slate-100 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      Open PDF Editor
                    </button>
                    <PWAInstallButton />
                  </div>
                </div>
              ) : (
                <div className="text-left space-y-5">
                  <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 pb-4">
                    <div>
                      <p className="text-sm font-semibold text-slate-950 dark:text-white">
                        {droppedFiles.length} {droppedFiles.length === 1 ? 'file' : 'files'} ready to process
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums mt-0.5">
                        {droppedFiles.map((f) => `${f.name} (${formatFileSize(f.size)})`).join(' · ')}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => fileInputRef.current?.click()}
                        className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 cursor-pointer"
                      >
                        Replace Files
                      </button>
                      <button
                        type="button"
                        onClick={() => setDroppedFiles([])}
                        className="rounded-lg px-3 py-1.5 text-xs font-medium text-slate-500 hover:text-slate-900 dark:hover:text-white cursor-pointer"
                      >
                        Clear
                      </button>
                    </div>
                  </div>

                  <div>
                    <p className="text-xs font-medium text-slate-500 dark:text-slate-400 uppercase tracking-wider mb-3">
                      Choose a tool for your uploaded {droppedFiles.length === 1 ? 'file' : 'files'}
                    </p>
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                      {recommendedTools.map((tool) => (
                        <button
                          key={tool.id}
                          type="button"
                          onClick={() => launchToolWithFiles(tool.id)}
                          className="flex items-center justify-between rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-3.5 text-left hover:border-blue-600 transition-colors cursor-pointer"
                        >
                          <div className="min-w-0 pr-2">
                            <p className="text-sm font-semibold text-slate-950 dark:text-white truncate">
                              {siteConfig.toolOverrides[tool.id]?.name || tool.name}
                            </p>
                            <p className="text-xs text-slate-500 dark:text-slate-400 truncate mt-0.5">
                              {tool.acceptLabel}
                            </p>
                          </div>
                          <ArrowRight className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* Search Tools Bar */}
            <div className="relative">
              <Search className="w-5 h-5 text-slate-400 absolute left-4 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search any tool (e.g., PDF to Word, Compress PDF, OCR, QR code, Redact, Excel)..."
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 pl-12 pr-4 py-3.5 text-sm text-slate-950 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
              {searchQuery.trim() && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  className="absolute right-3.5 top-1/2 -translate-y-1/2 text-xs font-medium text-slate-500 hover:text-slate-900 dark:hover:text-white cursor-pointer"
                >
                  Clear
                </button>
              )}
            </div>
          </div>
        </div>
      </section>

      <div className="mx-auto max-w-[1280px] px-4 sm:px-6 lg:px-8 py-12 space-y-16">
        {/* Instant Search Results when typing */}
        {searchQuery.trim() ? (
          <section className="space-y-5">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-xl font-bold text-slate-950 dark:text-white">
                Search Results ({filteredTools.length})
              </h2>
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="text-sm font-medium text-blue-700 dark:text-blue-400 hover:underline cursor-pointer"
              >
                Reset search
              </button>
            </div>
            {filteredTools.length > 0 ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                {filteredTools.map((tool) => (
                  <ToolCard key={tool.id} tool={tool} />
                ))}
              </div>
            ) : (
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-10 text-center">
                <p className="text-sm font-medium text-slate-900 dark:text-white">
                  No matching tools found for &ldquo;{searchQuery}&rdquo;.
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                  Try searching by file format like PDF, DOCX, XLSX, PNG, ZIP, or OCR.
                </p>
              </div>
            )}
          </section>
        ) : (
          <>
            {/* Popular Tools */}
            <section className="space-y-5">
              <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
                <div>
                  <h2 className="font-display text-2xl font-bold tracking-tight text-slate-950 dark:text-white">
                    Popular Tools
                  </h2>
                  <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
                    Fastest everyday utilities for PDFs, Office files, OCR scanning, and AI document analysis.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => navigate('/tools')}
                  className="inline-flex items-center gap-1.5 text-sm font-medium text-blue-700 dark:text-blue-400 hover:underline whitespace-nowrap shrink-0 cursor-pointer"
                >
                  View all {enabledTools.length} workspaces
                  <ArrowRight className="w-4 h-4" />
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                {popularTools.map((tool) => (
                  <ToolCard key={tool.id} tool={tool} />
                ))}
              </div>
            </section>

            {/* Recently Used & Favorites (only shown when populated) */}
            {(recentToolObjects.length > 0 || favoriteToolObjects.length > 0) && (
              <section className="grid grid-cols-1 lg:grid-cols-2 gap-8">
                {recentToolObjects.length > 0 && (
                  <div className="space-y-4">
                    <h2 className="font-display text-lg font-semibold text-slate-950 dark:text-white">
                      Recently Used
                    </h2>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      {recentToolObjects.map((tool) => (
                        <ToolCard key={tool.id} tool={tool} />
                      ))}
                    </div>
                  </div>
                )}
                {favoriteToolObjects.length > 0 && (
                  <div className="space-y-4">
                    <h2 className="font-display text-lg font-semibold text-slate-950 dark:text-white">
                      Your Favorites
                    </h2>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      {favoriteToolObjects.map((tool) => (
                        <ToolCard key={tool.id} tool={tool} />
                      ))}
                    </div>
                  </div>
                )}
              </section>
            )}

            {/* Complete Categorized Directory */}
            <section className="space-y-6">
              <div>
                <h2 className="font-display text-2xl font-bold tracking-tight text-slate-950 dark:text-white">
                  All Document &amp; File Tools
                </h2>
                <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
                  Filter by category to explore every PDF, Image, Word, Excel, PowerPoint, OCR, Archive, and AI utility.
                </p>
              </div>

              {/* Category Filter Strip */}
              <div className="flex items-center gap-2 overflow-x-auto pb-2">
                <button
                  type="button"
                  onClick={() => setActiveCategory('all')}
                  className={`rounded-lg px-3.5 py-2 text-xs font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                    activeCategory === 'all'
                      ? 'bg-slate-900 dark:bg-blue-600 text-white'
                      : 'border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  All Categories ({enabledTools.length})
                </button>
                {TOOL_CATEGORIES.map((cat) => {
                  const count = enabledTools.filter((t) => t.category === cat.id).length;
                  if (count === 0) return null;
                  const active = activeCategory === cat.id;
                  return (
                    <button
                      key={cat.id}
                      type="button"
                      onClick={() => setActiveCategory(cat.id)}
                      className={`rounded-lg px-3.5 py-2 text-xs font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                        active
                          ? 'bg-slate-900 dark:bg-blue-600 text-white'
                          : 'border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                      }`}
                    >
                      {cat.shortLabel} ({count})
                    </button>
                  );
                })}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                {filteredTools.map((tool) => (
                  <ToolCard key={tool.id} tool={tool} />
                ))}
              </div>
            </section>
          </>
        )}

        {/* How It Works */}
        <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-7 sm:p-10">
          <div className="max-w-2xl">
            <h2 className="font-display text-2xl font-bold tracking-tight text-slate-950 dark:text-white">
              How {siteConfig.branding.appName} Works
            </h2>
            <p className="mt-1.5 text-sm text-slate-600 dark:text-slate-400">
              Every tool uses a consistent, verified pipeline without confusing redirects or hidden limits.
            </p>
          </div>
          <div className="mt-8 grid grid-cols-1 md:grid-cols-3 gap-6">
            {[
              {
                step: '01',
                title: 'Upload or Capture Files',
                desc: 'Drag and drop single or multiple documents, pick from your device, or capture multi-page scans straight from your camera.',
              },
              {
                step: '02',
                title: 'Configure Exact Settings',
                desc: 'Select page ranges, compression presets, paper sizes, OCR languages, redaction areas, or AI extraction schemas with live previews.',
              },
              {
                step: '03',
                title: 'Verify & Download Output',
                desc: 'Review before-and-after file sizes, conversion notices, and output previews before downloading individual files or a clean ZIP bundle.',
              },
            ].map((item) => (
              <div
                key={item.step}
                className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 p-5"
              >
                <span className="font-mono text-xs font-semibold text-blue-700 dark:text-blue-400">
                  STEP {item.step}
                </span>
                <h3 className="mt-2 font-display text-base font-semibold text-slate-950 dark:text-white">
                  {item.title}
                </h3>
                <p className="mt-1.5 text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                  {item.desc}
                </p>
              </div>
            ))}
          </div>
        </section>

        {/* Privacy & Security Architecture */}
        <section className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-3">
            <div className="w-10 h-10 rounded-lg bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-400 flex items-center justify-center">
              <Lock className="w-5 h-5" />
            </div>
            <h3 className="font-display text-base font-semibold text-slate-950 dark:text-white">
              Local-First Browser Processing
            </h3>
            <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
              PDF merging, splitting, visual editing, permanent rasterized redaction, Office conversion, ZIP archiving, and Tesseract OCR execute directly on your device.
            </p>
          </div>

          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-3">
            <div className="w-10 h-10 rounded-lg bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-400 flex items-center justify-center">
              <Server className="w-5 h-5" />
            </div>
            <h3 className="font-display text-base font-semibold text-slate-950 dark:text-white">
              Automatic Server Cleanup
            </h3>
            <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
              Ghostscript PDF compression, 128-bit password encryption, and Sharp format conversion use isolated temporary directories purged immediately after each request.
            </p>
          </div>

          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-3">
            <div className="w-10 h-10 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-200 flex items-center justify-center">
              <ShieldCheck className="w-5 h-5" />
            </div>
            <h3 className="font-display text-base font-semibold text-slate-950 dark:text-white">
              Honest Technical Transparency
            </h3>
            <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
              Every tool discloses when formatting limitations apply, distinguishes text overlays from embedded PDF text, and never fakes compression or conversion outputs.
            </p>
          </div>
        </section>

        {/* Free AI Studio Spotlight */}
        <section className="rounded-2xl bg-slate-900 dark:bg-slate-900 border border-slate-800 p-7 sm:p-10 text-white space-y-6">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-6">
            <div className="max-w-2xl space-y-2.5">
              <div className="inline-flex items-center gap-2 text-xs font-medium text-sky-400">
                <Sparkles className="w-4 h-4" />
                100% Free AI Document &amp; Media Studio
              </div>
              <h2 className="font-display text-2xl sm:text-3xl font-bold tracking-tight">
                Chat with PDFs, extract tables to Excel, read charts, transcribe audio, and narrate docs.
              </h2>
              <p className="text-sm sm:text-base text-slate-300 leading-relaxed">
                Powered exclusively by fast, free-tier Gemini AI models — zero subscriptions, live streaming answers, structured JSON/Excel export, multimodal vision, and an inline PDF Editor AI Copilot.
              </p>
            </div>
            <button
              type="button"
              onClick={() => navigate('/tools/ai-assistant')}
              className="inline-flex items-center justify-center gap-2 rounded-lg bg-blue-600 hover:bg-blue-500 px-6 py-3 text-sm font-semibold text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Launch Free AI Studio
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 pt-2 border-t border-slate-800">
            {[
              { id: 'ai-assistant', title: 'Document Chat & 24 Workflows', sub: 'Live streaming Q&A, risks & compare' },
              { id: 'ai-data-extractor', title: 'Invoice & Table → Excel', sub: 'Structured JSON schema to XLSX/CSV' },
              { id: 'ai-vision', title: 'Vision Receipt & Chart AI', sub: 'Read photos, whiteboards & scans' },
              { id: 'ai-audio-transcribe', title: 'Audio Transcribe & Read Aloud', sub: 'Mic/MP3 to text + WAV narration' },
            ].map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => navigate(`/tools/${item.id}`)}
                className="rounded-xl border border-slate-800 bg-slate-950/70 hover:border-blue-500/70 p-4 text-left transition-colors cursor-pointer"
              >
                <p className="text-sm font-semibold text-white">{item.title}</p>
                <p className="mt-1 text-xs text-slate-400">{item.sub}</p>
              </button>
            ))}
          </div>
        </section>

        {/* Frequently Asked Questions */}
        <section className="max-w-3xl mx-auto space-y-5">
          <div className="text-center">
            <h2 className="font-display text-2xl font-bold tracking-tight text-slate-950 dark:text-white">
              Frequently Asked Questions
            </h2>
            <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
              Clear answers about privacy, supported file formats, and offline usage.
            </p>
          </div>

          <div className="divide-y divide-slate-200 dark:divide-slate-800 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
            {defaultFaqs.map((faq) => {
              const isOpen = openFaqId === faq.id;
              return (
                <div key={faq.id}>
                  <button
                    type="button"
                    onClick={() => setOpenFaqId(isOpen ? null : faq.id)}
                    className="w-full flex items-center justify-between gap-4 px-6 py-4 text-left hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors cursor-pointer"
                  >
                    <span className="text-sm font-semibold text-slate-950 dark:text-white">
                      {faq.question}
                    </span>
                    <ChevronDown
                      className={`w-4 h-4 text-slate-400 shrink-0 transition-transform ${
                        isOpen ? 'rotate-180' : ''
                      }`}
                    />
                  </button>
                  {isOpen && (
                    <div className="px-6 pb-5 text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                      {faq.answer}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      </div>
    </div>
  );
};
