import crypto from 'crypto';

const TOKEN_SECRET = process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');

export interface UserRecord {
  id: string;
  email: string;
  name: string;
  passwordHash: string;
  salt: string;
  role: 'user' | 'admin';
  plan: 'free' | 'premium';
  suspended: boolean;
  emailVerified: boolean;
  createdAt: string;
  favorites: string[];
  recentTools: string[];
  history: Array<{
    id: string;
    toolId: string;
    toolName: string;
    fileName: string;
    status: 'success' | 'error';
    timestamp: string;
    durationMs: number;
  }>;
}

export interface SiteBranding {
  appName: string;
  tagline: string;
  ownerName: string;
  primaryColor: string;
  logoDataUrl: string;
  faviconUrl: string;
  heroHeading: string;
  heroSubheading: string;
  footerNote: string;
  contactEmail: string;
}

export interface PlanConfig {
  free: {
    name: string;
    audience: string;
    priceMonthlyUsd: number;
    priceMonthlyInr: number;
    maxFileSizeMb: number;
    maxBatchFiles: number;
    dailyConversions: number;
    aiRequestsPerDay: number;
  };
  premium: {
    name: string;
    audience: string;
    priceMonthlyUsd: number;
    priceMonthlyInr: number;
    maxFileSizeMb: number;
    maxBatchFiles: number;
    dailyConversions: number;
    aiRequestsPerDay: number;
  };
}

export interface FaqItem {
  id: string;
  question: string;
  answer: string;
}

export interface ToolOverride {
  enabled?: boolean;
  name?: string;
  description?: string;
  popular?: boolean;
}

export interface ErrorLogEntry {
  id: string;
  toolId: string;
  message: string;
  timestamp: string;
}

export interface PlatformStats {
  totalConversions: number;
  successfulConversions: number;
  failedConversions: number;
  aiRequests: number;
  serverTempBytesProcessed: number;
  totalDurationMs: number;
  errorLogs: ErrorLogEntry[];
}

export interface PublicSiteConfig {
  branding: SiteBranding;
  plans: PlanConfig;
  faqs: FaqItem[];
  privacyPolicy: string;
  termsOfService: string;
  toolOverrides: Record<string, ToolOverride>;
  razorpayConfigured: boolean;
}

function hashPassword(password: string, salt?: string): { hash: string; salt: string } {
  const usedSalt = salt || crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, usedSalt, 64).toString('hex');
  return { hash: derived, salt: usedSalt };
}

function verifyPassword(password: string, hash: string, salt: string): boolean {
  const derived = crypto.scryptSync(password, salt, 64);
  const stored = Buffer.from(hash, 'hex');
  if (derived.length !== stored.length) return false;
  return crypto.timingSafeEqual(derived, stored);
}

export interface TokenPayload {
  sub: string;
  email: string;
  role: 'user' | 'admin';
  exp: number;
}

export function signToken(payload: Omit<TokenPayload, 'exp'>, ttlMs = 12 * 60 * 60 * 1000): string {
  const fullPayload: TokenPayload = { ...payload, exp: Date.now() + ttlMs };
  const body = Buffer.from(JSON.stringify(fullPayload)).toString('base64url');
  const sig = crypto.createHmac('sha256', TOKEN_SECRET).update(body).digest('base64url');
  return `${body}.${sig}`;
}

export function verifyToken(token: string | undefined): TokenPayload | null {
  if (!token) return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [body, sig] = parts;
  const expected = crypto.createHmac('sha256', TOKEN_SECRET).update(body).digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expected);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }
  try {
    const parsed = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as TokenPayload;
    if (!parsed.exp || parsed.exp < Date.now()) return null;
    return parsed;
  } catch {
    return null;
  }
}

class PlatformStore {
  users = new Map<string, UserRecord>();
  private claimedAdminHash: string | null = null;
  private claimedAdminSalt: string | null = null;
  private claimedAdminEmail: string = 'admin@documaster.app';

  branding: SiteBranding = {
    appName: 'DocuMaster',
    tagline: 'Every File. Every Tool. One Platform.',
    ownerName: 'Mausam Kumar',
    primaryColor: '#1D4ED8',
    logoDataUrl: '',
    faviconUrl: '/icon.svg',
    heroHeading: 'Everything You Need to Manage Your Files.',
    heroSubheading:
      'Convert, edit, merge, compress, scan with OCR, and analyze PDFs, images, spreadsheets, and Office documents with local-first browser processing.',
    footerNote: 'Processed locally in your browser whenever possible. Server tasks auto-delete temporary files immediately after completion.',
    contactEmail: 'support@documaster.app',
  };

  plans: PlanConfig = {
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
  };

  faqs: FaqItem[] = [
    {
      id: 'faq-1',
      question: 'Are all Pro and AI tools completely free to use?',
      answer:
        'Yes. DocuMaster unlocks every PDF, Image, Word, Excel, PowerPoint, OCR, and AI utility completely free with no paywalls or subscriptions. All AI features run on high-speed free-tier Gemini models including Document Chat, Structured Table Extraction, Vision OCR, Audio Transcription, Document Read-Aloud, and the PDF Editor AI Copilot.',
    },
    {
      id: 'faq-2',
      question: 'Are my uploaded files stored on your servers?',
      answer:
        'No. Over 80% of DocuMaster tools run 100% locally inside your browser using WebAssembly and the HTML5 Canvas API, meaning your files never leave your device. For server-assisted operations (Ghostscript compression, Sharp TIFF/AVIF conversion, or AI Studio tools), temporary files are processed in memory or isolated directories and automatically deleted immediately upon completion.',
    },
    {
      id: 'faq-3',
      question: 'Can I edit the existing text and form data inside an uploaded PDF?',
      answer:
        'Yes. In the Edit PDF studio, click any detected text line on your uploaded PDF to update it directly with automatic background color and font matching, use Find & Replace across all pages, edit native AcroForm fields, or let the built-in AI Copilot rewrite, translate, or batch-update lines on your page.',
    },
    {
      id: 'faq-4',
      question: 'Does PDF Redaction actually remove underlying text?',
      answer:
        'Yes. Unlike basic viewers that draw a black box over text, DocuMaster Permanent Redaction burns redacted regions directly into flattened page rasters and rebuilds the PDF page without the original text stream, making redacted data unselectable and unrecoverable.',
    },
    {
      id: 'faq-5',
      question: 'Are my documents used to train AI models?',
      answer:
        'Never. Document content sent to the AI Studio is transmitted solely to fulfill your immediate request and is isolated strictly as data so embedded text cannot override instructions.',
    },
  ];

  privacyPolicy = `DocuMaster (owned and developed by Mausam Kumar) is designed around local-first document processing. Tools labeled "Local · Browser" execute completely on your device without transmitting file bytes over the network. Tools labeled "Server · Auto-deleted" transmit only the file or extracted text needed for that specific operation over HTTPS, store temporary working files in isolated per-request directories, and permanently delete them as soon as the response finishes (with a 10-minute maximum failsafe sweep). We never sell user data and never use uploaded documents for AI model training.`;

  termsOfService = `DocuMaster is owned and developed by Mausam Kumar and provides document, PDF, image, spreadsheet, OCR, and AI utility tools. You retain full ownership of all files you process. You agree not to upload unlawful content or attempt to bypass document encryption without authorization. Output files should always be reviewed before legal, financial, or archival submission.`;

  toolOverrides: Record<string, ToolOverride> = {};

  stats: PlatformStats = {
    totalConversions: 0,
    successfulConversions: 0,
    failedConversions: 0,
    aiRequests: 0,
    serverTempBytesProcessed: 0,
    totalDurationMs: 0,
    errorLogs: [],
  };

  isAdminConfigured(): { envConfigured: boolean; claimed: boolean; needsClaim: boolean } {
    const envPwd = (process.env.ADMIN_PASSCODE || '').trim();
    const envConfigured = envPwd.length > 0;
    const claimed = Boolean(this.claimedAdminHash);
    return {
      envConfigured,
      claimed,
      needsClaim: !envConfigured && !claimed,
    };
  }

  claimAdmin(email: string, password: string): { token: string; user: ReturnType<PlatformStore['toPublicUser']> } {
    const status = this.isAdminConfigured();
    if (!status.needsClaim) {
      throw new Error('Administrator access has already been configured.');
    }
    if (!password || password.length < 8) {
      throw new Error('Admin password must be at least 8 characters long.');
    }
    const cleanEmail = (email || 'admin@documaster.app').trim().toLowerCase();
    const { hash, salt } = hashPassword(password);
    this.claimedAdminHash = hash;
    this.claimedAdminSalt = salt;
    this.claimedAdminEmail = cleanEmail;

    let adminUser = this.findUserByEmail(cleanEmail);
    if (!adminUser) {
      adminUser = {
        id: crypto.randomUUID(),
        email: cleanEmail,
        name: 'Platform Administrator',
        passwordHash: hash,
        salt,
        role: 'admin',
        plan: 'premium',
        suspended: false,
        emailVerified: true,
        createdAt: new Date().toISOString(),
        favorites: [],
        recentTools: [],
        history: [],
      };
      this.users.set(adminUser.id, adminUser);
    } else {
      adminUser.role = 'admin';
      adminUser.plan = 'premium';
    }

    const token = signToken({ sub: adminUser.id, email: adminUser.email, role: 'admin' });
    return { token, user: this.toPublicUser(adminUser) };
  }

  loginAdmin(passcode: string): { token: string; user: ReturnType<PlatformStore['toPublicUser']> } {
    const envPwd = (process.env.ADMIN_PASSCODE || '').trim();
    if (envPwd.length > 0) {
      const a = Buffer.from(passcode);
      const b = Buffer.from(envPwd);
      if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
        throw new Error('Invalid administrator passcode.');
      }
      let adminUser = this.findUserByEmail(this.claimedAdminEmail);
      if (!adminUser) {
        const { hash, salt } = hashPassword(envPwd);
        adminUser = {
          id: 'admin-root',
          email: this.claimedAdminEmail,
          name: 'Platform Administrator',
          passwordHash: hash,
          salt,
          role: 'admin',
          plan: 'premium',
          suspended: false,
          emailVerified: true,
          createdAt: new Date().toISOString(),
          favorites: [],
          recentTools: [],
          history: [],
        };
        this.users.set(adminUser.id, adminUser);
      }
      const token = signToken({ sub: adminUser.id, email: adminUser.email, role: 'admin' });
      return { token, user: this.toPublicUser(adminUser) };
    }

    if (!this.claimedAdminHash || !this.claimedAdminSalt) {
      throw new Error('Administrator account has not been set up yet. Complete first-run setup first.');
    }

    if (!verifyPassword(passcode, this.claimedAdminHash, this.claimedAdminSalt)) {
      throw new Error('Invalid administrator password.');
    }

    const adminUser = this.findUserByEmail(this.claimedAdminEmail);
    if (!adminUser) {
      throw new Error('Administrator record not found.');
    }
    const token = signToken({ sub: adminUser.id, email: adminUser.email, role: 'admin' });
    return { token, user: this.toPublicUser(adminUser) };
  }

  registerUser(name: string, email: string, password: string) {
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      throw new Error('Please enter a valid email address.');
    }
    if (!password || password.length < 8) {
      throw new Error('Password must be at least 8 characters long.');
    }
    if (this.findUserByEmail(cleanEmail)) {
      throw new Error('An account with this email already exists.');
    }
    const { hash, salt } = hashPassword(password);
    const user: UserRecord = {
      id: crypto.randomUUID(),
      email: cleanEmail,
      name: (name || cleanEmail.split('@')[0]).trim().slice(0, 80),
      passwordHash: hash,
      salt,
      role: 'user',
      plan: 'free',
      suspended: false,
      emailVerified: false,
      createdAt: new Date().toISOString(),
      favorites: [],
      recentTools: [],
      history: [],
    };
    this.users.set(user.id, user);
    const token = signToken({ sub: user.id, email: user.email, role: user.role });
    return { token, user: this.toPublicUser(user) };
  }

  loginUser(email: string, password: string) {
    const cleanEmail = email.trim().toLowerCase();
    const user = this.findUserByEmail(cleanEmail);
    if (!user || !verifyPassword(password, user.passwordHash, user.salt)) {
      throw new Error('Invalid email or password.');
    }
    if (user.suspended) {
      throw new Error('This account has been suspended by an administrator.');
    }
    const token = signToken({ sub: user.id, email: user.email, role: user.role });
    return { token, user: this.toPublicUser(user) };
  }

  findUserByEmail(email: string): UserRecord | undefined {
    const target = email.trim().toLowerCase();
    for (const u of this.users.values()) {
      if (u.email === target) return u;
    }
    return undefined;
  }

  toPublicUser(u: UserRecord) {
    return {
      id: u.id,
      email: u.email,
      name: u.name,
      role: u.role,
      plan: u.plan,
      suspended: u.suspended,
      emailVerified: u.emailVerified,
      createdAt: u.createdAt,
      favorites: u.favorites,
      recentTools: u.recentTools,
      history: u.history.slice(0, 50),
    };
  }

  getPublicSiteConfig(): PublicSiteConfig {
    return {
      branding: this.branding,
      plans: this.plans,
      faqs: this.faqs,
      privacyPolicy: this.privacyPolicy,
      termsOfService: this.termsOfService,
      toolOverrides: this.toolOverrides,
      razorpayConfigured: Boolean(process.env.RAZORPAY_KEY_ID && process.env.RAZORPAY_KEY_SECRET),
    };
  }

  recordEvent(params: {
    toolId: string;
    toolName?: string;
    fileName?: string;
    success: boolean;
    durationMs: number;
    bytesProcessed?: number;
    errorMessage?: string;
    isAi?: boolean;
    userId?: string;
  }) {
    this.stats.totalConversions += 1;
    if (params.success) {
      this.stats.successfulConversions += 1;
    } else {
      this.stats.failedConversions += 1;
      if (params.errorMessage) {
        this.stats.errorLogs.unshift({
          id: crypto.randomUUID(),
          toolId: params.toolId,
          message: params.errorMessage.slice(0, 240),
          timestamp: new Date().toISOString(),
        });
        this.stats.errorLogs = this.stats.errorLogs.slice(0, 100);
      }
    }
    if (params.isAi) this.stats.aiRequests += 1;
    if (params.bytesProcessed) this.stats.serverTempBytesProcessed += params.bytesProcessed;
    this.stats.totalDurationMs += Math.max(0, params.durationMs || 0);

    if (params.userId) {
      const user = this.users.get(params.userId);
      if (user) {
        user.recentTools = [params.toolId, ...user.recentTools.filter((t) => t !== params.toolId)].slice(0, 16);
        user.history.unshift({
          id: crypto.randomUUID(),
          toolId: params.toolId,
          toolName: params.toolName || params.toolId,
          fileName: params.fileName || 'file',
          status: params.success ? 'success' : 'error',
          timestamp: new Date().toISOString(),
          durationMs: params.durationMs,
        });
        user.history = user.history.slice(0, 50);
      }
    }
  }
}

export const platformStore = new PlatformStore();
