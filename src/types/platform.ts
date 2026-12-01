export type ToolCategoryId =
  | 'pdf-convert'
  | 'pdf-create'
  | 'pdf-editor'
  | 'pdf-organize'
  | 'pdf-optimize'
  | 'pdf-security'
  | 'image'
  | 'word'
  | 'excel'
  | 'powerpoint'
  | 'ocr'
  | 'general'
  | 'ai';

export type ProcessingLocation = 'local' | 'server' | 'hybrid';

export type WorkspaceType =
  | 'pdf-convert'
  | 'pdf-create'
  | 'pdf-editor'
  | 'pdf-organize'
  | 'pdf-optimize'
  | 'pdf-security'
  | 'image-convert'
  | 'image-editor'
  | 'image-info'
  | 'word'
  | 'excel'
  | 'powerpoint'
  | 'ocr'
  | 'general'
  | 'ai';

export interface ToolDefinition {
  id: string;
  name: string;
  shortDescription: string;
  category: ToolCategoryId;
  workspace: WorkspaceType;
  processing: ProcessingLocation;
  accept: string;
  acceptLabel: string;
  multiple?: boolean;
  popular?: boolean;
  iconName: string;
  keywords: string[];
  faqs?: Array<{ q: string; a: string }>;
}

export interface CategoryMeta {
  id: ToolCategoryId;
  label: string;
  shortLabel: string;
  description: string;
  accentClass: string;
}

export interface OutputFileResult {
  id: string;
  name: string;
  blob: Blob;
  mimeType: string;
  size: number;
  previewUrl?: string;
  previewText?: string;
  meta?: Record<string, string | number>;
}

export interface ProcessingReport {
  outputs: OutputFileResult[];
  warnings?: string[];
  stats?: Array<{ label: string; value: string }>;
  textResult?: string;
}

export interface PublicUser {
  id: string;
  email: string;
  name: string;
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

export interface PlanTier {
  name: string;
  audience: string;
  priceMonthlyUsd: number;
  priceMonthlyInr: number;
  maxFileSizeMb: number;
  maxBatchFiles: number;
  dailyConversions: number;
  aiRequestsPerDay: number;
}

export interface SiteConfig {
  branding: SiteBranding;
  plans: {
    free: PlanTier;
    premium: PlanTier;
  };
  faqs: Array<{ id: string; question: string; answer: string }>;
  privacyPolicy: string;
  termsOfService: string;
  toolOverrides: Record<
    string,
    { enabled?: boolean; name?: string; description?: string; popular?: boolean }
  >;
  razorpayConfigured: boolean;
}
