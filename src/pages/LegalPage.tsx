import React, { useEffect } from 'react';
import { usePlatform } from '../context/PlatformContext';

export const LegalPage: React.FC<{ type: 'privacy' | 'terms' }> = ({ type }) => {
  const { siteConfig } = usePlatform();
  const title = type === 'privacy' ? 'Privacy Policy' : 'Terms of Service';
  const ownerName = siteConfig.branding.ownerName || 'Mausam Kumar';

  useEffect(() => {
    document.title = `${title} – ${siteConfig.branding.appName}`;
  }, [title, siteConfig.branding.appName]);

  const fallbackPrivacy = `1. Local-First Processing: Most ${siteConfig.branding.appName} utilities (owned and developed by ${ownerName})—including PDF merging, splitting, visual editing, permanent rasterized redaction, Office conversion, ZIP archiving, and Tesseract OCR—execute directly inside your browser. Files processed locally never leave your device.\n\n2. Server-Assisted Tools: Certain specialized utilities (Ghostscript PDF compression, 128-bit password encryption/decryption, Sharp archival image conversion, and Gemini AI document analysis) transmit file data over HTTPS to our backend. Temporary files are stored in isolated per-request directories and deleted automatically immediately after processing finishes.\n\n3. Optional Accounts: Creating an account is optional. Account credentials are hashed with scrypt and session tokens are stored in memory. Contact ${siteConfig.branding.contactEmail} for data inquiries.`;

  const fallbackTerms = `1. Authorized Use: You may only process, convert, decrypt, or analyze documents that you own or are legally authorized to handle. Password removal requires supplying the authorized document password.\n\n2. Conversion Accuracy: Automated conversions (such as PDF to Word, PDF to Excel, OCR, and AI extraction) preserve structure as accurately as technically possible, but complex layouts should always be reviewed before official or legal submission.\n\n3. Ownership & Availability: ${siteConfig.branding.appName} is owned and developed by ${ownerName} and provided on an as-is basis. For inquiries or support, reach out to ${siteConfig.branding.contactEmail}.`;

  const content =
    type === 'privacy'
      ? siteConfig.privacyPolicy || fallbackPrivacy
      : siteConfig.termsOfService || fallbackTerms;

  return (
    <div className="mx-auto max-w-3xl px-4 sm:px-6 lg:px-8 py-12 space-y-6">
      <div className="border-b border-slate-200 dark:border-slate-800 pb-5">
        <h1 className="font-display text-3xl font-bold tracking-tight text-slate-950 dark:text-white">
          {title}
        </h1>
        <p className="mt-1.5 text-sm text-slate-500 dark:text-slate-400">
          {siteConfig.branding.appName} · Owned &amp; Developed by {ownerName} · Contact: {siteConfig.branding.contactEmail}
        </p>
      </div>

      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 sm:p-8 space-y-4">
        {content.split(/\n{2,}/).map((paragraph, idx) => (
          <p
            key={idx}
            className="text-sm sm:text-base text-slate-700 dark:text-slate-300 leading-relaxed whitespace-pre-line"
          >
            {paragraph}
          </p>
        ))}
      </div>
    </div>
  );
};
