import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import type { PublicUser, SiteConfig } from '../types/platform';

interface PlatformContextValue {
  route: string;
  navigate: (path: string) => void;
  theme: 'light' | 'dark';
  toggleTheme: () => void;
  siteConfig: SiteConfig;
  refreshSiteConfig: () => Promise<void>;
  user: PublicUser | null;
  authToken: string | null;
  setSession: (token: string | null, user: PublicUser | null) => void;
  logout: () => void;
  favorites: string[];
  recentTools: string[];
  toggleFavorite: (toolId: string) => void;
  markToolUsed: (toolId: string) => void;
  pendingFiles: File[];
  setPendingFiles: (files: File[]) => void;
}

const DEFAULT_CONFIG: SiteConfig = {
  branding: {
    appName: 'DocuMaster',
    tagline: 'Every File. Every Tool. One Platform.',
    ownerName: 'Mausam Kumar',
    primaryColor: '#1D4ED8',
    logoDataUrl: '',
    faviconUrl: '/icon.svg',
    heroHeading: 'Everything You Need to Manage Your Files.',
    heroSubheading:
      'Convert, edit, merge, compress, scan with OCR, and analyze PDFs, images, spreadsheets, and Office documents with local-first browser processing.',
    footerNote:
      'Processed locally in your browser whenever possible. Server tasks auto-delete temporary files immediately after completion.',
    contactEmail: 'support@documaster.app',
  },
  plans: {
    free: {
      name: 'All-Access Free',
      audience: '100% Free Forever · No Credit Card',
      priceMonthlyUsd: 0,
      priceMonthlyInr: 0,
      maxFileSizeMb: 250,
      maxBatchFiles: 100,
      dailyConversions: 10000,
      aiRequestsPerDay: 1000,
    },
    premium: {
      name: 'AI Pro Suite (Free Edition)',
      audience: 'Unlocked Free for Everyone',
      priceMonthlyUsd: 0,
      priceMonthlyInr: 0,
      maxFileSizeMb: 250,
      maxBatchFiles: 100,
      dailyConversions: 10000,
      aiRequestsPerDay: 1000,
    },
  },
  faqs: [],
  privacyPolicy: '',
  termsOfService: '',
  toolOverrides: {},
  razorpayConfigured: false,
};

const PlatformContext = createContext<PlatformContextValue | null>(null);

export const PlatformProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [route, setRoute] = useState<string>(() => window.location.pathname || '/');
  const [theme, setTheme] = useState<'light' | 'dark'>(() => {
    try {
      const saved = localStorage.getItem('documaster_theme');
      if (saved === 'dark' || saved === 'light') return saved;
    } catch {
      // ignore storage restrictions
    }
    return 'light';
  });
  const [siteConfig, setSiteConfig] = useState<SiteConfig>(DEFAULT_CONFIG);
  // Bearer token is strictly held in React memory (never persisted to localStorage)
  const [authToken, setAuthToken] = useState<string | null>(null);
  const [user, setUser] = useState<PublicUser | null>(null);
  const [favorites, setFavorites] = useState<string[]>(() => {
    try {
      return JSON.parse(localStorage.getItem('documaster_favorites') || '[]');
    } catch {
      return [];
    }
  });
  const [recentTools, setRecentTools] = useState<string[]>(() => {
    try {
      return JSON.parse(localStorage.getItem('documaster_recent') || '[]');
    } catch {
      return [];
    }
  });
  const [pendingFiles, setPendingFiles] = useState<File[]>([]);

  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    try {
      localStorage.setItem('documaster_theme', theme);
    } catch {
      // ignore
    }
  }, [theme]);

  const toggleTheme = useCallback(() => {
    setTheme((prev) => (prev === 'light' ? 'dark' : 'light'));
  }, []);

  const refreshSiteConfig = useCallback(async () => {
    try {
      const resp = await fetch('/api/site-config');
      if (resp.ok) {
        const data = (await resp.json()) as SiteConfig;
        setSiteConfig(data);
        if (data.branding?.primaryColor) {
          document.documentElement.style.setProperty('--brand-primary', data.branding.primaryColor);
        }
        if (data.branding?.faviconUrl) {
          const link = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
          if (link) link.href = data.branding.faviconUrl;
        }
      }
    } catch {
      // Keep default config when offline
    }
  }, []);

  useEffect(() => {
    void refreshSiteConfig();
  }, [refreshSiteConfig]);

  useEffect(() => {
    const onPopState = () => {
      setRoute(window.location.pathname || '/');
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const navigate = useCallback((path: string) => {
    if (path !== window.location.pathname) {
      window.history.pushState({}, '', path);
    }
    setRoute(path);
    window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
  }, []);

  const setSession = useCallback((token: string | null, nextUser: PublicUser | null) => {
    setAuthToken(token);
    setUser(nextUser);
    if (nextUser) {
      if (nextUser.favorites?.length) setFavorites(nextUser.favorites);
      if (nextUser.recentTools?.length) setRecentTools(nextUser.recentTools);
    }
  }, []);

  const logout = useCallback(() => {
    setAuthToken(null);
    setUser(null);
  }, []);

  const syncUserPrefs = useCallback(
    async (nextFavs: string[], nextRecent: string[]) => {
      if (!authToken) return;
      try {
        const resp = await fetch('/api/auth/preferences', {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${authToken}`,
          },
          body: JSON.stringify({ favorites: nextFavs, recentTools: nextRecent }),
        });
        if (resp.ok) {
          const data = await resp.json();
          if (data.user) setUser(data.user);
        }
      } catch {
        // non-blocking
      }
    },
    [authToken]
  );

  const toggleFavorite = useCallback(
    (toolId: string) => {
      setFavorites((prev) => {
        const next = prev.includes(toolId) ? prev.filter((id) => id !== toolId) : [toolId, ...prev];
        try {
          localStorage.setItem('documaster_favorites', JSON.stringify(next));
        } catch {
          // ignore
        }
        void syncUserPrefs(next, recentTools);
        return next;
      });
    },
    [recentTools, syncUserPrefs]
  );

  const markToolUsed = useCallback(
    (toolId: string) => {
      setRecentTools((prev) => {
        const next = [toolId, ...prev.filter((id) => id !== toolId)].slice(0, 12);
        try {
          localStorage.setItem('documaster_recent', JSON.stringify(next));
        } catch {
          // ignore
        }
        void syncUserPrefs(favorites, next);
        return next;
      });
    },
    [favorites, syncUserPrefs]
  );

  return (
    <PlatformContext.Provider
      value={{
        route,
        navigate,
        theme,
        toggleTheme,
        siteConfig,
        refreshSiteConfig,
        user,
        authToken,
        setSession,
        logout,
        favorites,
        recentTools,
        toggleFavorite,
        markToolUsed,
        pendingFiles,
        setPendingFiles,
      }}
    >
      {children}
    </PlatformContext.Provider>
  );
};

export function usePlatform() {
  const ctx = useContext(PlatformContext);
  if (!ctx) throw new Error('usePlatform must be used within PlatformProvider');
  return ctx;
}
