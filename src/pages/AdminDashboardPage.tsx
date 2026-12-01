import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  Check,
  CreditCard,
  LogOut,
  Palette,
  Plus,
  RefreshCw,
  Shield,
  Sliders,
  Trash2,
  Users,
} from 'lucide-react';
import { TOOLS_REGISTRY } from '../config/toolsRegistry';
import { usePlatform } from '../context/PlatformContext';
import type { PublicUser, SiteBranding, SiteConfig } from '../types/platform';
import { formatFileSize } from '../utils/fileUtils';

interface AdminStatus {
  configured: boolean;
  viaEnv: boolean;
  needsClaim: boolean;
}

interface AdminStats {
  totalUsers: number;
  totalConversions: number;
  successfulConversions: number;
  failedConversions: number;
  totalAiRequests: number;
  totalBytesProcessed: number;
  avgDurationMs: number;
  toolUsage: Record<string, number>;
  recentErrors: Array<{ toolId: string; message: string; timestamp: string }>;
}

type AdminTab = 'monitoring' | 'branding' | 'tools' | 'users' | 'plans';

export const AdminDashboardPage: React.FC = () => {
  const { authToken, user, setSession, logout, siteConfig, refreshSiteConfig } = usePlatform();
  const [adminStatus, setAdminStatus] = useState<AdminStatus | null>(null);
  const [claimEmail, setClaimEmail] = useState('admin@documaster.app');
  const [passcode, setPasscode] = useState('');
  const [authError, setAuthError] = useState<string | null>(null);
  const [authLoading, setAuthLoading] = useState(false);

  const [activeTab, setActiveTab] = useState<AdminTab>('monitoring');
  const [stats, setStats] = useState<AdminStats | null>(null);
  const [usersList, setUsersList] = useState<PublicUser[]>([]);
  const [brandingForm, setBrandingForm] = useState<SiteBranding>(siteConfig.branding);
  const [plansForm, setPlansForm] = useState<SiteConfig['plans']>(siteConfig.plans);
  const [faqsForm, setFaqsForm] = useState<SiteConfig['faqs']>(siteConfig.faqs);
  const [privacyForm, setPrivacyForm] = useState(siteConfig.privacyPolicy);
  const [termsForm, setTermsForm] = useState(siteConfig.termsOfService);
  const [toolSearch, setToolSearch] = useState('');
  const [saveMessage, setSaveMessage] = useState<string | null>(null);

  const isAdmin = Boolean(authToken && user?.role === 'admin');

  useEffect(() => {
    document.title = `Admin Console – ${siteConfig.branding.appName}`;
  }, [siteConfig.branding.appName]);

  const loadStatus = useCallback(async () => {
    try {
      const resp = await fetch('/api/admin/status');
      if (resp.ok) {
        setAdminStatus(await resp.json());
      }
    } catch {
      // ignore offline
    }
  }, []);

  const loadOverview = useCallback(async () => {
    if (!authToken) return;
    try {
      const resp = await fetch('/api/admin/overview', {
        headers: { Authorization: `Bearer ${authToken}` },
      });
      if (resp.ok) {
        const data = await resp.json();
        setStats(data.stats);
        setUsersList(data.users || []);
        if (data.config) {
          setBrandingForm(data.config.branding);
          setPlansForm(data.config.plans);
          setFaqsForm(data.config.faqs || []);
          setPrivacyForm(data.config.privacyPolicy || '');
          setTermsForm(data.config.termsOfService || '');
        }
      }
    } catch {
      // ignore
    }
  }, [authToken]);

  useEffect(() => {
    void loadStatus();
  }, [loadStatus]);

  useEffect(() => {
    if (isAdmin) {
      void loadOverview();
    }
  }, [isAdmin, loadOverview]);

  const handleClaimOrLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    setAuthLoading(true);
    try {
      const isClaim = adminStatus?.needsClaim;
      const endpoint = isClaim ? '/api/admin/claim' : '/api/admin/login';
      const body = isClaim ? { email: claimEmail, password: passcode } : { passcode };
      const resp = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || 'Admin authentication failed.');
      setSession(data.token, data.user);
      setPasscode('');
      await loadStatus();
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Unable to authenticate.');
    } finally {
      setAuthLoading(false);
    }
  };

  const flashSaved = (msg: string) => {
    setSaveMessage(msg);
    setTimeout(() => setSaveMessage(null), 3500);
  };

  const handleLogoUpload = (file: File | undefined) => {
    if (!file) return;
    if (file.size > 200_000) {
      flashSaved('Please select a logo image smaller than 200 KB.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setBrandingForm((prev) => ({ ...prev, logoDataUrl: reader.result as string }));
      }
    };
    reader.readAsDataURL(file);
  };

  const saveBrandingAndContent = async () => {
    if (!authToken) return;
    const bResp = await fetch('/api/admin/branding', {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`,
      },
      body: JSON.stringify(brandingForm),
    });
    if (!bResp.ok) {
      const err = await bResp.json();
      flashSaved(err.error || 'Failed to save branding.');
      return;
    }
    const cResp = await fetch('/api/admin/content', {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`,
      },
      body: JSON.stringify({
        faqs: faqsForm.filter((f) => f.question.trim() && f.answer.trim()),
        privacyPolicy: privacyForm,
        termsOfService: termsForm,
      }),
    });
    if (!cResp.ok) {
      const err = await cResp.json();
      flashSaved(err.error || 'Branding saved, but content update failed.');
      return;
    }
    await refreshSiteConfig();
    flashSaved('Branding, FAQs, and legal documents saved.');
  };

  const savePlans = async () => {
    if (!authToken) return;
    const resp = await fetch('/api/admin/plans', {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`,
      },
      body: JSON.stringify(plansForm),
    });
    if (!resp.ok) {
      const err = await resp.json();
      flashSaved(err.error || 'Failed to save subscription plans.');
      return;
    }
    await refreshSiteConfig();
    flashSaved('Subscription tiers and limits updated.');
  };

  const updateToolOverride = async (
    toolId: string,
    patch: { enabled?: boolean; name?: string; popular?: boolean }
  ) => {
    if (!authToken) return;
    const resp = await fetch(`/api/admin/tools/${encodeURIComponent(toolId)}`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`,
      },
      body: JSON.stringify(patch),
    });
    if (resp.ok) {
      await refreshSiteConfig();
      flashSaved(`Updated ${toolId}.`);
    }
  };

  const updateUser = async (
    userId: string,
    patch: { suspended?: boolean; role?: 'user' | 'admin'; plan?: 'free' | 'premium' }
  ) => {
    if (!authToken) return;
    const resp = await fetch(`/api/admin/users/${encodeURIComponent(userId)}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`,
      },
      body: JSON.stringify(patch),
    });
    if (resp.ok) {
      await loadOverview();
      flashSaved('User account updated.');
    }
  };

  if (!isAdmin) {
    return (
      <div className="mx-auto max-w-md px-4 py-14 space-y-6">
        <div className="text-center space-y-2">
          <div className="w-12 h-12 rounded-xl bg-slate-900 dark:bg-blue-700 text-white mx-auto flex items-center justify-center">
            <Shield className="w-6 h-6" />
          </div>
          <h1 className="font-display text-2xl font-bold text-slate-950 dark:text-white">
            {adminStatus?.needsClaim ? 'First-Run Admin Setup' : 'Admin Console Sign In'}
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            {adminStatus?.needsClaim
              ? 'No admin password has been claimed yet. Create an 8+ character administrator password to lock the Admin Console.'
              : adminStatus?.viaEnv
              ? 'Enter the ADMIN_PASSCODE configured in your server environment secrets.'
              : 'Sign in with your claimed administrator password.'}
          </p>
        </div>

        <form
          onSubmit={handleClaimOrLogin}
          className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-4"
        >
          {adminStatus?.needsClaim && (
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Administrator Email
              </label>
              <input
                type="email"
                required
                value={claimEmail}
                onChange={(e) => setClaimEmail(e.target.value)}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2 text-sm text-slate-950 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>
          )}

          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
              {adminStatus?.needsClaim ? 'Set Administrator Password (min 8 chars)' : 'Admin Password / Passcode'}
            </label>
            <input
              type="password"
              required
              minLength={adminStatus?.needsClaim ? 8 : 1}
              value={passcode}
              onChange={(e) => setPasscode(e.target.value)}
              placeholder={adminStatus?.needsClaim ? 'Create a strong password' : 'Enter admin password'}
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2 text-sm text-slate-950 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-600"
            />
          </div>

          {authError && (
            <p className="rounded-lg border border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/40 px-3 py-2 text-xs text-rose-700 dark:text-rose-300">
              {authError}
            </p>
          )}

          <button
            type="submit"
            disabled={authLoading}
            className="w-full rounded-lg bg-slate-900 dark:bg-blue-600 hover:bg-slate-800 dark:hover:bg-blue-500 disabled:opacity-50 py-2.5 text-sm font-semibold text-white transition-colors cursor-pointer"
          >
            {authLoading
              ? 'Verifying...'
              : adminStatus?.needsClaim
              ? 'Claim & Lock Admin Console'
              : 'Unlock Admin Console'}
          </button>
        </form>
      </div>
    );
  }

  const tabs: Array<{ id: AdminTab; label: string; icon: React.ReactNode }> = [
    { id: 'monitoring', label: 'Monitoring', icon: <Activity className="w-4 h-4" /> },
    { id: 'branding', label: 'Branding & Content', icon: <Palette className="w-4 h-4" /> },
    { id: 'tools', label: 'Tools', icon: <Sliders className="w-4 h-4" /> },
    { id: 'users', label: 'Users', icon: <Users className="w-4 h-4" /> },
    { id: 'plans', label: 'Plans & Billing', icon: <CreditCard className="w-4 h-4" /> },
  ];

  const filteredTools = TOOLS_REGISTRY.filter((t) => {
    const q = toolSearch.trim().toLowerCase();
    if (!q) return true;
    return t.name.toLowerCase().includes(q) || t.id.toLowerCase().includes(q);
  });

  const topTools = Object.entries(stats?.toolUsage || {})
    .sort((a, b) => b[1] - a[1])
    .slice(0, 8);

  return (
    <div className="mx-auto max-w-[1280px] px-4 sm:px-6 lg:px-8 py-8 space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-5">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-950 dark:text-white">
            Admin Console
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            Manage branding, tool availability, subscription limits, user accounts, and live runtime telemetry.
          </p>
        </div>
        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={() => void loadOverview()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Refresh
          </button>
          <button
            type="button"
            onClick={logout}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            Sign Out
          </button>
        </div>
      </div>

      {saveMessage && (
        <div className="rounded-lg border border-emerald-200 dark:border-emerald-900 bg-emerald-50 dark:bg-emerald-950/40 px-4 py-2.5 text-sm text-emerald-900 dark:text-emerald-200 flex items-center gap-2">
          <Check className="w-4 h-4 shrink-0" />
          {saveMessage}
        </div>
      )}

      {/* Navigation Tabs */}
      <div className="flex items-center gap-2 overflow-x-auto pb-1">
        {tabs.map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setActiveTab(tab.id)}
            className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-xs font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
              activeTab === tab.id
                ? 'bg-slate-900 dark:bg-blue-600 text-white'
                : 'border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            {tab.icon}
            {tab.label}
          </button>
        ))}
      </div>

      {/* TAB 1: MONITORING */}
      {activeTab === 'monitoring' && (
        <div className="space-y-6">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 tabular-nums">
            {[
              { label: 'Total Conversions', value: String(stats?.totalConversions ?? 0) },
              {
                label: 'Success / Failed',
                value: `${stats?.successfulConversions ?? 0} / ${stats?.failedConversions ?? 0}`,
              },
              { label: 'AI Assistant Calls', value: String(stats?.totalAiRequests ?? 0) },
              {
                label: 'Avg Duration / Data',
                value: `${stats?.avgDurationMs ?? 0} ms · ${formatFileSize(stats?.totalBytesProcessed ?? 0)}`,
              },
            ].map((kpi) => (
              <div
                key={kpi.label}
                className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5"
              >
                <p className="text-xs font-medium text-slate-500 dark:text-slate-400">{kpi.label}</p>
                <p className="mt-2 font-display text-2xl font-bold text-slate-950 dark:text-white">
                  {kpi.value}
                </p>
              </div>
            ))}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
              <h2 className="font-display text-base font-semibold text-slate-950 dark:text-white">
                Top Tool Usage (Current Server Uptime)
              </h2>
              {topTools.length > 0 ? (
                <div className="space-y-2.5 tabular-nums">
                  {topTools.map(([toolId, count]) => (
                    <div key={toolId} className="flex items-center justify-between text-sm">
                      <span className="font-mono text-xs text-slate-700 dark:text-slate-300">
                        {toolId}
                      </span>
                      <span className="font-semibold text-slate-950 dark:text-white">{count} runs</span>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-sm text-slate-500 dark:text-slate-400">
                  No tool runs logged in this server session yet.
                </p>
              )}
            </div>

            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
              <h2 className="font-display text-base font-semibold text-slate-950 dark:text-white">
                Recent Error Log
              </h2>
              {stats?.recentErrors?.length ? (
                <div className="space-y-2.5 max-h-64 overflow-y-auto">
                  {stats.recentErrors.map((err, idx) => (
                    <div
                      key={`${err.timestamp}-${idx}`}
                      className="rounded-lg border border-rose-200 dark:border-rose-900/60 bg-rose-50/50 dark:bg-rose-950/30 p-3 text-xs"
                    >
                      <div className="flex items-center justify-between text-rose-800 dark:text-rose-300 font-medium">
                        <span className="font-mono">{err.toolId}</span>
                        <span className="tabular-nums">{new Date(err.timestamp).toLocaleTimeString()}</span>
                      </div>
                      <p className="mt-1 text-slate-700 dark:text-slate-300">{err.message}</p>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-sm text-slate-500 dark:text-slate-400">
                  Zero runtime errors recorded.
                </p>
              )}
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: BRANDING & CONTENT */}
      {activeTab === 'branding' && (
        <div className="space-y-6 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Application Name
              </label>
              <input
                type="text"
                value={brandingForm.appName}
                onChange={(e) => setBrandingForm({ ...brandingForm, appName: e.target.value })}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm text-slate-950 dark:text-white"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Tagline
              </label>
              <input
                type="text"
                value={brandingForm.tagline}
                onChange={(e) => setBrandingForm({ ...brandingForm, tagline: e.target.value })}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm text-slate-950 dark:text-white"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Owner &amp; Developer
              </label>
              <input
                type="text"
                value={brandingForm.ownerName || ''}
                onChange={(e) => setBrandingForm({ ...brandingForm, ownerName: e.target.value })}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm text-slate-950 dark:text-white"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Primary Accent Color (Hex)
              </label>
              <div className="flex items-center gap-3">
                <input
                  type="color"
                  value={brandingForm.primaryColor}
                  onChange={(e) =>
                    setBrandingForm({ ...brandingForm, primaryColor: e.target.value })
                  }
                  className="h-9 w-12 rounded border border-slate-300 dark:border-slate-700 cursor-pointer"
                />
                <input
                  type="text"
                  value={brandingForm.primaryColor}
                  onChange={(e) =>
                    setBrandingForm({ ...brandingForm, primaryColor: e.target.value })
                  }
                  className="flex-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono text-slate-950 dark:text-white"
                />
              </div>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Contact Email
              </label>
              <input
                type="email"
                value={brandingForm.contactEmail}
                onChange={(e) =>
                  setBrandingForm({ ...brandingForm, contactEmail: e.target.value })
                }
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm text-slate-950 dark:text-white"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Custom Logo Image (PNG/SVG, max 200 KB)
              </label>
              <input
                type="file"
                accept="image/png,image/svg+xml,image/webp,image/jpeg"
                onChange={(e) => handleLogoUpload(e.target.files?.[0])}
                className="block w-full text-xs text-slate-600 dark:text-slate-400"
              />
              {brandingForm.logoDataUrl && (
                <button
                  type="button"
                  onClick={() => setBrandingForm({ ...brandingForm, logoDataUrl: '' })}
                  className="mt-1.5 text-xs text-rose-600 hover:underline cursor-pointer"
                >
                  Reset to default icon
                </button>
              )}
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Hero Heading
              </label>
              <input
                type="text"
                value={brandingForm.heroHeading}
                onChange={(e) =>
                  setBrandingForm({ ...brandingForm, heroHeading: e.target.value })
                }
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm text-slate-950 dark:text-white"
              />
            </div>
            <div className="md:col-span-2">
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Hero Subheading
              </label>
              <textarea
                rows={2}
                value={brandingForm.heroSubheading}
                onChange={(e) =>
                  setBrandingForm({ ...brandingForm, heroSubheading: e.target.value })
                }
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm text-slate-950 dark:text-white"
              />
            </div>
            <div className="md:col-span-2">
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Footer Privacy Note
              </label>
              <input
                type="text"
                value={brandingForm.footerNote}
                onChange={(e) => setBrandingForm({ ...brandingForm, footerNote: e.target.value })}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm text-slate-950 dark:text-white"
              />
            </div>
          </div>

          {/* FAQs */}
          <div className="pt-5 border-t border-slate-200 dark:border-slate-800 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-sm font-semibold text-slate-950 dark:text-white">
                Homepage FAQs
              </h3>
              <button
                type="button"
                onClick={() =>
                  setFaqsForm([
                    ...faqsForm,
                    { id: `faq-${Date.now()}`, question: '', answer: '' },
                  ])
                }
                className="inline-flex items-center gap-1 rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                Add FAQ
              </button>
            </div>
            {faqsForm.map((faq, index) => (
              <div
                key={faq.id}
                className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-2.5"
              >
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={faq.question}
                    placeholder="Question"
                    onChange={(e) => {
                      const next = [...faqsForm];
                      next[index] = { ...faq, question: e.target.value };
                      setFaqsForm(next);
                    }}
                    className="flex-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-1.5 text-sm text-slate-950 dark:text-white"
                  />
                  <button
                    type="button"
                    onClick={() => setFaqsForm(faqsForm.filter((f) => f.id !== faq.id))}
                    className="p-2 text-slate-400 hover:text-rose-600 cursor-pointer"
                    aria-label="Remove FAQ"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
                <textarea
                  rows={2}
                  value={faq.answer}
                  placeholder="Answer"
                  onChange={(e) => {
                    const next = [...faqsForm];
                    next[index] = { ...faq, answer: e.target.value };
                    setFaqsForm(next);
                  }}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-1.5 text-sm text-slate-950 dark:text-white"
                />
              </div>
            ))}
          </div>

          {/* Legal Pages */}
          <div className="pt-5 border-t border-slate-200 dark:border-slate-800 grid grid-cols-1 md:grid-cols-2 gap-5">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Privacy Policy Content
              </label>
              <textarea
                rows={5}
                value={privacyForm}
                onChange={(e) => setPrivacyForm(e.target.value)}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs text-slate-950 dark:text-white"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Terms of Service Content
              </label>
              <textarea
                rows={5}
                value={termsForm}
                onChange={(e) => setTermsForm(e.target.value)}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs text-slate-950 dark:text-white"
              />
            </div>
          </div>

          <div className="flex justify-end">
            <button
              type="button"
              onClick={() => void saveBrandingAndContent()}
              className="rounded-lg bg-blue-700 hover:bg-blue-800 px-5 py-2.5 text-sm font-semibold text-white cursor-pointer"
            >
              Save Branding &amp; Content
            </button>
          </div>
        </div>
      )}

      {/* TAB 3: TOOL MANAGEMENT */}
      {activeTab === 'tools' && (
        <div className="space-y-4">
          <input
            type="search"
            value={toolSearch}
            onChange={(e) => setToolSearch(e.target.value)}
            placeholder="Filter tools by name or ID..."
            className="w-full max-w-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 py-2 text-sm text-slate-950 dark:text-white"
          />
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-sm text-left">
                <thead className="bg-slate-50 dark:bg-slate-950/60 text-xs uppercase text-slate-500 dark:text-slate-400">
                  <tr>
                    <th className="px-5 py-3 font-medium">Tool</th>
                    <th className="px-5 py-3 font-medium">Category</th>
                    <th className="px-5 py-3 font-medium">Status</th>
                    <th className="px-5 py-3 font-medium">Homepage Popular</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                  {filteredTools.map((tool) => {
                    const ov = siteConfig.toolOverrides[tool.id];
                    const enabled = ov?.enabled !== false;
                    const popular = ov?.popular !== undefined ? ov.popular : Boolean(tool.popular);
                    return (
                      <tr key={tool.id}>
                        <td className="px-5 py-3">
                          <p className="font-medium text-slate-950 dark:text-white">
                            {ov?.name || tool.name}
                          </p>
                          <p className="font-mono text-xs text-slate-500">{tool.id}</p>
                        </td>
                        <td className="px-5 py-3 text-slate-600 dark:text-slate-400">
                          {tool.category}
                        </td>
                        <td className="px-5 py-3">
                          <button
                            type="button"
                            onClick={() => void updateToolOverride(tool.id, { enabled: !enabled })}
                            className={`rounded-md px-3 py-1 text-xs font-semibold cursor-pointer ${
                              enabled
                                ? 'bg-emerald-100 dark:bg-emerald-950 text-emerald-800 dark:text-emerald-300'
                                : 'bg-slate-200 dark:bg-slate-800 text-slate-600 dark:text-slate-400'
                            }`}
                          >
                            {enabled ? 'Enabled' : 'Hidden'}
                          </button>
                        </td>
                        <td className="px-5 py-3">
                          <button
                            type="button"
                            onClick={() => void updateToolOverride(tool.id, { popular: !popular })}
                            className={`rounded-md px-3 py-1 text-xs font-semibold cursor-pointer ${
                              popular
                                ? 'bg-blue-100 dark:bg-blue-950 text-blue-800 dark:text-blue-300'
                                : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400'
                            }`}
                          >
                            {popular ? 'Featured' : 'Standard'}
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 4: USERS */}
      {activeTab === 'users' && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead className="bg-slate-50 dark:bg-slate-950/60 text-xs uppercase text-slate-500 dark:text-slate-400">
                <tr>
                  <th className="px-5 py-3 font-medium">User</th>
                  <th className="px-5 py-3 font-medium">Role</th>
                  <th className="px-5 py-3 font-medium">Plan</th>
                  <th className="px-5 py-3 font-medium">Status</th>
                  <th className="px-5 py-3 font-medium">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {usersList.map((u) => (
                  <tr key={u.id}>
                    <td className="px-5 py-3">
                      <p className="font-medium text-slate-950 dark:text-white">{u.name}</p>
                      <p className="text-xs text-slate-500">{u.email}</p>
                    </td>
                    <td className="px-5 py-3 capitalize text-slate-700 dark:text-slate-300">
                      {u.role}
                    </td>
                    <td className="px-5 py-3 capitalize text-slate-700 dark:text-slate-300">
                      {u.plan}
                    </td>
                    <td className="px-5 py-3">
                      <span
                        className={
                          u.suspended
                            ? 'text-rose-700 dark:text-rose-400 font-medium'
                            : 'text-emerald-700 dark:text-emerald-400 font-medium'
                        }
                      >
                        {u.suspended ? 'Suspended' : 'Active'}
                      </span>
                    </td>
                    <td className="px-5 py-3">
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() =>
                            void updateUser(u.id, { plan: u.plan === 'free' ? 'premium' : 'free' })
                          }
                          className="rounded-md border border-slate-300 dark:border-slate-700 px-2.5 py-1 text-xs font-medium text-slate-700 dark:text-slate-200 cursor-pointer"
                        >
                          Switch to {u.plan === 'free' ? 'Pro' : 'Free'}
                        </button>
                        <button
                          type="button"
                          onClick={() => void updateUser(u.id, { suspended: !u.suspended })}
                          className="rounded-md border border-slate-300 dark:border-slate-700 px-2.5 py-1 text-xs font-medium text-slate-700 dark:text-slate-200 cursor-pointer"
                        >
                          {u.suspended ? 'Reactivate' : 'Suspend'}
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
                {!usersList.length && (
                  <tr>
                    <td colSpan={5} className="px-5 py-8 text-center text-slate-500">
                      No registered users yet.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 5: PLANS & BILLING */}
      {activeTab === 'plans' && (
        <div className="space-y-6 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6">
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 p-4 text-xs text-slate-600 dark:text-slate-300">
            <strong>Razorpay Integration Status:</strong>{' '}
            {siteConfig.razorpayConfigured
              ? 'RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET are configured in server secrets.'
              : 'Not configured. Set RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET in Settings > Secrets to enable live Indian INR billing.'}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {(['free', 'premium'] as const).map((tierKey) => {
              const tier = plansForm[tierKey];
              return (
                <div
                  key={tierKey}
                  className="rounded-xl border border-slate-200 dark:border-slate-800 p-5 space-y-4"
                >
                  <h3 className="font-display text-base font-semibold capitalize text-slate-950 dark:text-white">
                    {tierKey} Plan Configuration
                  </h3>
                  <div className="grid grid-cols-2 gap-3 text-xs">
                    <div className="col-span-2">
                      <label className="block font-medium text-slate-600 dark:text-slate-400 mb-1">
                        Tier Name
                      </label>
                      <input
                        type="text"
                        value={tier.name}
                        onChange={(e) =>
                          setPlansForm({
                            ...plansForm,
                            [tierKey]: { ...tier, name: e.target.value },
                          })
                        }
                        className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-1.5 text-sm text-slate-950 dark:text-white"
                      />
                    </div>
                    <div>
                      <label className="block font-medium text-slate-600 dark:text-slate-400 mb-1">
                        Monthly USD ($)
                      </label>
                      <input
                        type="number"
                        min={0}
                        value={tier.priceMonthlyUsd}
                        onChange={(e) =>
                          setPlansForm({
                            ...plansForm,
                            [tierKey]: { ...tier, priceMonthlyUsd: Number(e.target.value) },
                          })
                        }
                        className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-1.5 text-sm tabular-nums text-slate-950 dark:text-white"
                      />
                    </div>
                    <div>
                      <label className="block font-medium text-slate-600 dark:text-slate-400 mb-1">
                        Monthly INR (₹)
                      </label>
                      <input
                        type="number"
                        min={0}
                        value={tier.priceMonthlyInr}
                        onChange={(e) =>
                          setPlansForm({
                            ...plansForm,
                            [tierKey]: { ...tier, priceMonthlyInr: Number(e.target.value) },
                          })
                        }
                        className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-1.5 text-sm tabular-nums text-slate-950 dark:text-white"
                      />
                    </div>
                    <div>
                      <label className="block font-medium text-slate-600 dark:text-slate-400 mb-1">
                        Max File Size (MB)
                      </label>
                      <input
                        type="number"
                        min={1}
                        value={tier.maxFileSizeMb}
                        onChange={(e) =>
                          setPlansForm({
                            ...plansForm,
                            [tierKey]: { ...tier, maxFileSizeMb: Number(e.target.value) },
                          })
                        }
                        className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-1.5 text-sm tabular-nums text-slate-950 dark:text-white"
                      />
                    </div>
                    <div>
                      <label className="block font-medium text-slate-600 dark:text-slate-400 mb-1">
                        Max Batch Files
                      </label>
                      <input
                        type="number"
                        min={1}
                        value={tier.maxBatchFiles}
                        onChange={(e) =>
                          setPlansForm({
                            ...plansForm,
                            [tierKey]: { ...tier, maxBatchFiles: Number(e.target.value) },
                          })
                        }
                        className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-1.5 text-sm tabular-nums text-slate-950 dark:text-white"
                      />
                    </div>
                    <div>
                      <label className="block font-medium text-slate-600 dark:text-slate-400 mb-1">
                        Daily Conversions
                      </label>
                      <input
                        type="number"
                        min={1}
                        value={tier.dailyConversions}
                        onChange={(e) =>
                          setPlansForm({
                            ...plansForm,
                            [tierKey]: { ...tier, dailyConversions: Number(e.target.value) },
                          })
                        }
                        className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-1.5 text-sm tabular-nums text-slate-950 dark:text-white"
                      />
                    </div>
                    <div>
                      <label className="block font-medium text-slate-600 dark:text-slate-400 mb-1">
                        AI Requests / Day
                      </label>
                      <input
                        type="number"
                        min={0}
                        value={tier.aiRequestsPerDay}
                        onChange={(e) =>
                          setPlansForm({
                            ...plansForm,
                            [tierKey]: { ...tier, aiRequestsPerDay: Number(e.target.value) },
                          })
                        }
                        className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-1.5 text-sm tabular-nums text-slate-950 dark:text-white"
                      />
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          <div className="flex justify-end">
            <button
              type="button"
              onClick={() => void savePlans()}
              className="rounded-lg bg-blue-700 hover:bg-blue-800 px-5 py-2.5 text-sm font-semibold text-white cursor-pointer"
            >
              Save Plan Limits
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
