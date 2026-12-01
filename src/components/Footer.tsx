import React from 'react';
import { ShieldCheck } from 'lucide-react';
import { usePlatform } from '../context/PlatformContext';
import { PWAInstallButton } from './PWAWidgets';

export const Footer: React.FC = () => {
  const { navigate, siteConfig } = usePlatform();
  const ownerName = siteConfig.branding.ownerName || 'Mausam Kumar';

  return (
    <footer className="mt-20 border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950">
      <div className="mx-auto max-w-[1360px] px-4 sm:px-6 lg:px-8 py-12">
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-10">
          <div className="space-y-3">
            <div className="flex items-center gap-2.5">
              <img src="./icon.svg" alt={siteConfig.branding.appName} className="w-7 h-7 rounded-md" />
              <span className="font-display text-base font-bold text-slate-950 dark:text-white">
                {siteConfig.branding.appName}
              </span>
            </div>
            <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
              {siteConfig.branding.tagline}
            </p>
            <p className="text-xs font-medium text-slate-700 dark:text-slate-300">
              Owned &amp; Developed by <span className="font-semibold text-slate-950 dark:text-white">{ownerName}</span>
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed flex items-start gap-2">
              <ShieldCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
              <span>{siteConfig.branding.footerNote}</span>
            </p>
            <div className="pt-2">
              <PWAInstallButton compact />
            </div>
          </div>

          <div>
            <h3 className="text-sm font-semibold text-slate-950 dark:text-white mb-3">Popular Tools</h3>
            <ul className="space-y-2 text-sm text-slate-600 dark:text-slate-400">
              <li><button type="button" onClick={() => navigate('/tools/pdf-to-word')} className="hover:text-blue-700 dark:hover:text-blue-400 cursor-pointer">PDF to Word</button></li>
              <li><button type="button" onClick={() => navigate('/tools/merge-pdf')} className="hover:text-blue-700 dark:hover:text-blue-400 cursor-pointer">Merge PDF</button></li>
              <li><button type="button" onClick={() => navigate('/tools/compress-pdf')} className="hover:text-blue-700 dark:hover:text-blue-400 cursor-pointer">Compress PDF</button></li>
              <li><button type="button" onClick={() => navigate('/tools/pdf-editor')} className="hover:text-blue-700 dark:hover:text-blue-400 cursor-pointer">Edit PDF</button></li>
              <li><button type="button" onClick={() => navigate('/tools/ocr-scanner')} className="hover:text-blue-700 dark:hover:text-blue-400 cursor-pointer">OCR & Document Scanner</button></li>
              <li><button type="button" onClick={() => navigate('/tools/ai-assistant')} className="hover:text-blue-700 dark:hover:text-blue-400 cursor-pointer">AI Document Assistant</button></li>
            </ul>
          </div>

          <div>
            <h3 className="text-sm font-semibold text-slate-950 dark:text-white mb-3">Categories</h3>
            <ul className="space-y-2 text-sm text-slate-600 dark:text-slate-400">
              <li><button type="button" onClick={() => navigate('/category/pdf-convert')} className="hover:text-blue-700 dark:hover:text-blue-400 cursor-pointer">PDF Conversion & Creation</button></li>
              <li><button type="button" onClick={() => navigate('/category/pdf-security')} className="hover:text-blue-700 dark:hover:text-blue-400 cursor-pointer">PDF Security & Redaction</button></li>
              <li><button type="button" onClick={() => navigate('/category/image')} className="hover:text-blue-700 dark:hover:text-blue-400 cursor-pointer">Image Studio</button></li>
              <li><button type="button" onClick={() => navigate('/category/word')} className="hover:text-blue-700 dark:hover:text-blue-400 cursor-pointer">Word & PowerPoint Tools</button></li>
              <li><button type="button" onClick={() => navigate('/category/excel')} className="hover:text-blue-700 dark:hover:text-blue-400 cursor-pointer">Excel & Spreadsheet Tools</button></li>
              <li><button type="button" onClick={() => navigate('/category/general')} className="hover:text-blue-700 dark:hover:text-blue-400 cursor-pointer">General File Utilities</button></li>
            </ul>
          </div>

          <div>
            <h3 className="text-sm font-semibold text-slate-950 dark:text-white mb-3">Platform & Legal</h3>
            <ul className="space-y-2 text-sm text-slate-600 dark:text-slate-400">
              <li><button type="button" onClick={() => navigate('/pricing')} className="hover:text-blue-700 dark:hover:text-blue-400 cursor-pointer">Pricing & Limits</button></li>
              <li><button type="button" onClick={() => navigate('/privacy')} className="hover:text-blue-700 dark:hover:text-blue-400 cursor-pointer">Privacy & File Retention</button></li>
              <li><button type="button" onClick={() => navigate('/terms')} className="hover:text-blue-700 dark:hover:text-blue-400 cursor-pointer">Terms of Service</button></li>
              <li><button type="button" onClick={() => navigate('/profile')} className="hover:text-blue-700 dark:hover:text-blue-400 cursor-pointer">Account & History</button></li>
              <li><button type="button" onClick={() => navigate('/admin')} className="hover:text-blue-700 dark:hover:text-blue-400 cursor-pointer">Admin Dashboard</button></li>
              <li className="pt-1 text-xs text-slate-500">
                Contact: <a href={`mailto:${siteConfig.branding.contactEmail}`} className="underline hover:text-blue-600">{siteConfig.branding.contactEmail}</a>
              </li>
            </ul>
          </div>
        </div>

        <div className="mt-10 pt-6 border-t border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row items-center justify-between gap-4 text-xs text-slate-500 dark:text-slate-400">
          <p>
            © {new Date().getFullYear()} {siteConfig.branding.appName} · Owned &amp; Developed by{' '}
            <span className="font-medium text-slate-700 dark:text-slate-200">{ownerName}</span>. All rights reserved.
          </p>
          <p>Uploaded documents are never used for AI training · Automatic temporary file deletion active</p>
        </div>
      </div>
    </footer>
  );
};
