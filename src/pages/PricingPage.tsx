import React, { useEffect } from 'react';
import { ArrowRight, Check, Lock, Sparkles, Zap } from 'lucide-react';
import { usePlatform } from '../context/PlatformContext';

export const PricingPage: React.FC = () => {
  const { navigate, siteConfig } = usePlatform();

  useEffect(() => {
    document.title = `100% Free Edition – ${siteConfig.branding.appName}`;
  }, [siteConfig.branding.appName]);

  const { free } = siteConfig.plans;

  const includedCapabilities = [
    {
      title: 'All PDF, Image & Office Studios',
      items: [
        'Adobe-style Edit PDF studio (direct text editing, native AcroForm editing, Find & Replace, signatures)',
        'Merge, Split, Compress (Ghostscript), 128-bit Encrypt/Unlock & Permanent Rasterized Redaction',
        'Batch Image Studio (JPG, PNG, WebP, AVIF, TIFF, SVG, HEIC, Collage, EXIF)',
        'Word (DOCX), Excel (XLSX/CSV), PowerPoint (PPTX), ZIP & Dev Utilities',
      ],
    },
    {
      title: 'Full Free-Tier AI Suite Unlocked',
      items: [
        'Multi-turn Streaming AI Document Chat & 24 Specialized Document Workflows',
        'PDF Editor Built-in AI Copilot (1-click rewrite, translate, fix grammar & prompt-to-edit page)',
        'AI Structured Data Extractor (Invoices, POs, Resumes, Contracts → Excel, CSV & JSON)',
        'AI Vision Reader (Receipts, Charts, Whiteboards), Audio Transcriber & Document Read-Aloud (WAV)',
      ],
    },
  ];

  const limits = [
    { label: 'Price', value: '$0 / ₹0 Forever' },
    { label: 'Account or Credit Card Required', value: 'None — instant access' },
    { label: 'Maximum file size per upload', value: `${free.maxFileSizeMb} MB` },
    { label: 'Maximum files per batch', value: `${free.maxBatchFiles} files` },
    { label: 'Daily conversions', value: 'Unlimited local + high server allowance' },
    { label: 'AI Engine Tier', value: '100% Free-Tier Gemini Models (Hydrogen, Flash Lite, Vision, Transcribe, TTS)' },
    { label: 'Watermarks on exported PDFs or images', value: 'Never added automatically' },
  ];

  return (
    <div className="mx-auto max-w-[1120px] px-4 sm:px-6 lg:px-8 py-12 space-y-12">
      <div className="text-center max-w-2xl mx-auto space-y-3">
        <p className="text-xs font-semibold uppercase tracking-wider text-blue-700 dark:text-blue-400">
          All-Free Edition
        </p>
        <h1 className="font-display text-3xl sm:text-4xl font-bold tracking-tight text-slate-950 dark:text-white">
          Every Pro Tool &amp; AI Feature — 100% Free
        </h1>
        <p className="text-sm sm:text-base text-slate-600 dark:text-slate-400">
          No paywalls, no trial watermarks, and no subscription lockouts. Every local document studio and free-tier Gemini AI workflow is unlocked immediately.
        </p>
      </div>

      {/* Single Transparent All-Access Free Card */}
      <div className="rounded-2xl border-2 border-blue-700 dark:border-blue-500 bg-white dark:bg-slate-900 p-7 sm:p-9 shadow-sm space-y-8">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-6 border-b border-slate-200 dark:border-slate-800 pb-6">
          <div>
            <h2 className="font-display text-2xl font-bold text-slate-950 dark:text-white">
              {free.name}
            </h2>
            <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
              {free.audience}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-4">
            <div className="tabular-nums">
              <span className="font-display text-4xl font-bold text-slate-950 dark:text-white">$0</span>
              <span className="text-sm text-slate-500 dark:text-slate-400"> / forever</span>
            </div>
            <button
              type="button"
              onClick={() => navigate('/tools/ai-assistant')}
              className="inline-flex items-center gap-2 rounded-lg bg-blue-700 hover:bg-blue-800 px-5 py-2.5 text-sm font-semibold text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Sparkles className="w-4 h-4" />
              Launch Free AI Studio
            </button>
            <button
              type="button"
              onClick={() => navigate('/tools/pdf-editor')}
              className="inline-flex items-center gap-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 px-5 py-2.5 text-sm font-semibold text-slate-900 dark:text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Open PDF Editor
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
          {includedCapabilities.map((group) => (
            <div key={group.title} className="space-y-3">
              <h3 className="font-display text-base font-semibold text-slate-950 dark:text-white">
                {group.title}
              </h3>
              <ul className="space-y-2.5 text-sm text-slate-700 dark:text-slate-300">
                {group.items.map((item) => (
                  <li key={item} className="flex items-start gap-2.5">
                    <Check className="w-4 h-4 text-emerald-600 dark:text-emerald-400 mt-0.5 shrink-0" />
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-4 border-t border-slate-200 dark:border-slate-800 text-xs text-slate-600 dark:text-slate-400">
          <div className="flex items-start gap-2.5">
            <Lock className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
            <span>Core PDF, image, Office, ZIP, and OCR tools run directly inside your browser for instant zero-upload privacy.</span>
          </div>
          <div className="flex items-start gap-2.5">
            <Zap className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0 mt-0.5" />
            <span>AI tools run exclusively on free-tier Gemini models via secure server routes with automatic temporary file deletion.</span>
          </div>
        </div>
      </div>

      {/* Specification Matrix */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800">
          <h2 className="font-display text-lg font-semibold text-slate-950 dark:text-white">
            Included Workspace Specifications
          </h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm text-left">
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800 tabular-nums">
              {limits.map((r) => (
                <tr key={r.label}>
                  <td className="px-6 py-3.5 font-medium text-slate-800 dark:text-slate-200 w-1/2">
                    {r.label}
                  </td>
                  <td className="px-6 py-3.5 text-slate-700 dark:text-slate-300 font-medium">
                    {r.value}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
