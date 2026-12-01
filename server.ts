import 'dotenv/config';
import express, { type NextFunction, type Request, type Response } from 'express';
import fs from 'fs';
import multer from 'multer';
import path from 'path';
import { fileURLToPath } from 'url';
import { z } from 'zod';
import {
  createRateLimiter,
  initTempStorage,
  isPdfBuffer,
  sanitizeFilename,
} from './server/middleware/security.ts';
import {
  platformStore,
  verifyToken,
  type TokenPayload,
} from './server/services/authAndAdminStore.ts';
import {
  aiRewritePdfBlock,
  aiSuggestPdfPageEdits,
  analyzeDocumentWithGemini,
  analyzeImageWithGeminiVision,
  extractStructuredJsonWithGemini,
  recognizeHandwritingWithGemini,
  streamAnalyzeDocumentWithGemini,
  streamChatWithDocumentGemini,
  synthesizeSpeechWithGemini,
  transcribeAudioWithGemini,
  type AiModelMode,
  type AiOutputFormat,
  type AiTaskId,
  type StructuredExtractionPreset,
  type TtsVoiceName,
} from './server/services/geminiService.ts';
import {
  compressPdfBuffer,
  protectPdfBuffer,
  unlockPdfBuffer,
  type CompressionPreset,
} from './server/services/ghostscriptService.ts';
import {
  inspectImageWithSharp,
  processImageWithSharp,
  type ServerImageFormat,
} from './server/services/sharpService.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const isProduction = process.env.NODE_ENV === 'production';

// Extend Express Request with authenticated payload
declare global {
  namespace Express {
    interface Request {
      authUser?: TokenPayload;
    }
  }
}

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 60 * 1024 * 1024, // 60 MB ceiling per file
    files: 5,
  },
});

function extractBearer(req: Request): TokenPayload | null {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) return null;
  return verifyToken(header.slice(7).trim());
}

function requireAuth(req: Request, res: Response, next: NextFunction) {
  const payload = extractBearer(req);
  if (!payload) {
    res.status(401).json({ error: 'Authentication required. Please sign in.' });
    return;
  }
  req.authUser = payload;
  next();
}

function requireAdmin(req: Request, res: Response, next: NextFunction) {
  const payload = extractBearer(req);
  if (!payload || payload.role !== 'admin') {
    res.status(403).json({ error: 'Administrator permission required.' });
    return;
  }
  req.authUser = payload;
  next();
}

async function startServer() {
  await initTempStorage();

  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '15mb' }));
  app.use(express.urlencoded({ extended: true, limit: '15mb' }));

  // Basic security headers (compatible with AI Studio iframe embedding)
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  const apiLimiter = createRateLimiter({ windowMs: 60_000, max: 120, bucket: 'api' });
  const aiLimiter = createRateLimiter({ windowMs: 60_000, max: 60, bucket: 'ai' });
  const authLimiter = createRateLimiter({ windowMs: 60_000, max: 20, bucket: 'auth' });

  app.use('/api/', apiLimiter);

  // ---------------- SEO: robots.txt & sitemap.xml ----------------
  app.get('/robots.txt', (_req, res) => {
    const base = (process.env.APP_URL || '').replace(/\/$/, '');
    res.type('text/plain').send(
      [
        'User-agent: *',
        'Allow: /',
        'Disallow: /api/',
        'Disallow: /admin',
        base ? `Sitemap: ${base}/sitemap.xml` : 'Sitemap: /sitemap.xml',
      ].join('\n')
    );
  });

  app.get('/sitemap.xml', (req, res) => {
    const origin =
      (process.env.APP_URL && process.env.APP_URL !== 'MY_APP_URL'
        ? process.env.APP_URL
        : `${req.protocol}://${req.get('host')}`).replace(/\/$/, '');
    const routes = [
      '/',
      '/tools',
      '/pricing',
      '/tools/pdf-to-word',
      '/tools/word-to-pdf',
      '/tools/image-to-pdf',
      '/tools/pdf-to-jpg',
      '/tools/merge-pdf',
      '/tools/split-pdf',
      '/tools/compress-pdf',
      '/tools/pdf-editor',
      '/tools/pdf-to-excel',
      '/tools/ocr-scanner',
      '/tools/ai-assistant',
      '/tools/image-converter',
      '/tools/image-editor',
      '/tools/excel-to-pdf',
      '/tools/protect-pdf',
      '/tools/redact-pdf',
      '/tools/zip-files',
      '/tools/qr-generator',
    ];
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${routes
  .map(
    (r) => `  <url>
    <loc>${origin}${r}</loc>
    <changefreq>weekly</changefreq>
  </url>`
  )
  .join('\n')}
</urlset>`;
    res.type('application/xml').send(xml);
  });

  // ---------------- Public Site Config & Health ----------------
  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', timestamp: new Date().toISOString() });
  });

  app.get('/api/site-config', (_req, res) => {
    res.json(platformStore.getPublicSiteConfig());
  });

  // Record client-side conversion metrics (non-sensitive metadata only)
  const telemetrySchema = z.object({
    toolId: z.string().min(1).max(80),
    toolName: z.string().max(120).optional(),
    fileName: z.string().max(160).optional(),
    success: z.boolean(),
    durationMs: z.number().min(0).max(600_000),
    errorMessage: z.string().max(300).optional(),
  });

  app.post('/api/telemetry/event', (req, res) => {
    const parsed = telemetrySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid telemetry payload' });
      return;
    }
    const auth = extractBearer(req);
    platformStore.recordEvent({
      ...parsed.data,
      fileName: parsed.data.fileName ? sanitizeFilename(parsed.data.fileName) : undefined,
      userId: auth?.sub,
    });
    res.json({ ok: true });
  });

  // ---------------- Server PDF Routes (Ghostscript) ----------------
  app.post('/api/pdf/compress', upload.single('file'), async (req, res) => {
    const started = Date.now();
    try {
      if (!req.file || !req.file.buffer?.length) {
        res.status(400).json({ error: 'Please upload a non-empty PDF file.' });
        return;
      }
      if (!isPdfBuffer(req.file.buffer)) {
        res.status(400).json({ error: 'Uploaded file is not a valid PDF document.' });
        return;
      }
      const presetRaw = String(req.body.preset || 'recommended');
      const preset: CompressionPreset = (['low', 'recommended', 'high', 'custom'].includes(presetRaw)
        ? presetRaw
        : 'recommended') as CompressionPreset;
      const customDpi = req.body.customDpi ? Number(req.body.customDpi) : undefined;
      const grayscale = req.body.grayscale === 'true';
      const monochrome = req.body.monochrome === 'true';
      const linearize = req.body.linearize === 'true';

      const result = await compressPdfBuffer(req.file.buffer, {
        preset,
        customDpi,
        grayscale,
        monochrome,
        linearize,
      });

      const auth = extractBearer(req);
      platformStore.recordEvent({
        toolId: grayscale ? 'grayscale-pdf' : linearize ? 'linearize-pdf' : 'compress-pdf',
        fileName: sanitizeFilename(req.file.originalname),
        success: true,
        durationMs: Date.now() - started,
        bytesProcessed: req.file.buffer.length,
        userId: auth?.sub,
      });

      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('X-Original-Size', String(result.originalSize));
      res.setHeader('X-Compressed-Size', String(result.compressedSize));
      if (result.warning) {
        res.setHeader('X-Processing-Warning', encodeURIComponent(result.warning));
      }
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="${sanitizeFilename(req.file.originalname.replace(/\.pdf$/i, '') + '_optimized.pdf')}"`
      );
      res.send(result.buffer);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'PDF optimization failed.';
      platformStore.recordEvent({
        toolId: 'compress-pdf',
        success: false,
        durationMs: Date.now() - started,
        errorMessage: msg,
      });
      res.status(422).json({ error: msg });
    }
  });

  app.post('/api/pdf/protect', upload.single('file'), async (req, res) => {
    const started = Date.now();
    try {
      if (!req.file || !isPdfBuffer(req.file.buffer)) {
        res.status(400).json({ error: 'Please upload a valid PDF file.' });
        return;
      }
      const userPassword = String(req.body.userPassword || '').trim();
      const ownerPassword = String(req.body.ownerPassword || '').trim();
      if (!userPassword || userPassword.length < 3) {
        res.status(400).json({ error: 'Please provide a password with at least 3 characters.' });
        return;
      }
      const buffer = await protectPdfBuffer(req.file.buffer, {
        userPassword,
        ownerPassword: ownerPassword || undefined,
        allowPrinting: req.body.allowPrinting !== 'false',
        allowCopying: req.body.allowCopying !== 'false',
        allowEditing: req.body.allowEditing === 'true',
      });

      const auth = extractBearer(req);
      platformStore.recordEvent({
        toolId: 'protect-pdf',
        fileName: sanitizeFilename(req.file.originalname),
        success: true,
        durationMs: Date.now() - started,
        bytesProcessed: req.file.buffer.length,
        userId: auth?.sub,
      });

      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="${sanitizeFilename(req.file.originalname.replace(/\.pdf$/i, '') + '_protected.pdf')}"`
      );
      res.send(buffer);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to encrypt PDF.';
      platformStore.recordEvent({
        toolId: 'protect-pdf',
        success: false,
        durationMs: Date.now() - started,
        errorMessage: msg,
      });
      res.status(422).json({ error: msg });
    }
  });

  app.post('/api/pdf/unlock', upload.single('file'), async (req, res) => {
    const started = Date.now();
    try {
      if (!req.file || !isPdfBuffer(req.file.buffer)) {
        res.status(400).json({ error: 'Please upload a valid PDF file.' });
        return;
      }
      const password = String(req.body.password || '');
      if (!password) {
        res.status(400).json({ error: 'Authorized PDF password is required.' });
        return;
      }
      const buffer = await unlockPdfBuffer(req.file.buffer, password);
      const auth = extractBearer(req);
      platformStore.recordEvent({
        toolId: 'unlock-pdf',
        fileName: sanitizeFilename(req.file.originalname),
        success: true,
        durationMs: Date.now() - started,
        bytesProcessed: req.file.buffer.length,
        userId: auth?.sub,
      });

      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="${sanitizeFilename(req.file.originalname.replace(/\.pdf$/i, '') + '_unlocked.pdf')}"`
      );
      res.send(buffer);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to unlock PDF.';
      platformStore.recordEvent({
        toolId: 'unlock-pdf',
        success: false,
        durationMs: Date.now() - started,
        errorMessage: msg,
      });
      res.status(422).json({ error: msg });
    }
  });

  // ---------------- Server Image Routes (Sharp) ----------------
  app.post('/api/image/process', upload.single('file'), async (req, res) => {
    const started = Date.now();
    try {
      if (!req.file || !req.file.buffer?.length) {
        res.status(400).json({ error: 'Please upload an image file.' });
        return;
      }
      const formatRaw = String(req.body.format || 'png').toLowerCase();
      const formatMap: Record<string, ServerImageFormat> = {
        jpg: 'jpeg',
        jpeg: 'jpeg',
        png: 'png',
        webp: 'webp',
        tiff: 'tiff',
        tif: 'tiff',
        avif: 'avif',
        gif: 'gif',
      };
      const format = formatMap[formatRaw] || 'png';
      const result = await processImageWithSharp(req.file.buffer, {
        format,
        quality: req.body.quality ? Number(req.body.quality) : 85,
        width: req.body.width ? Number(req.body.width) : undefined,
        height: req.body.height ? Number(req.body.height) : undefined,
        rotate: req.body.rotate ? Number(req.body.rotate) : undefined,
        flipHorizontal: req.body.flipHorizontal === 'true',
        flipVertical: req.body.flipVertical === 'true',
        grayscale: req.body.grayscale === 'true',
        blur: req.body.blur ? Number(req.body.blur) : undefined,
        sharpen: req.body.sharpen === 'true',
        brightness: req.body.brightness ? Number(req.body.brightness) : undefined,
        saturation: req.body.saturation ? Number(req.body.saturation) : undefined,
        backgroundColor: req.body.backgroundColor ? String(req.body.backgroundColor) : undefined,
        dpi: req.body.dpi ? Number(req.body.dpi) : undefined,
      });

      const auth = extractBearer(req);
      platformStore.recordEvent({
        toolId: 'image-server-process',
        fileName: sanitizeFilename(req.file.originalname),
        success: true,
        durationMs: Date.now() - started,
        bytesProcessed: req.file.buffer.length,
        userId: auth?.sub,
      });

      res.setHeader('Content-Type', result.mimeType);
      res.setHeader('X-Image-Width', String(result.width));
      res.setHeader('X-Image-Height', String(result.height));
      res.send(result.buffer);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Server image conversion failed.';
      platformStore.recordEvent({
        toolId: 'image-server-process',
        success: false,
        durationMs: Date.now() - started,
        errorMessage: msg,
      });
      res.status(422).json({ error: msg });
    }
  });

  app.post('/api/image/inspect', upload.single('file'), async (req, res) => {
    try {
      if (!req.file || !req.file.buffer?.length) {
        res.status(400).json({ error: 'Please upload an image file.' });
        return;
      }
      const info = await inspectImageWithSharp(req.file.buffer);
      res.json(info);
    } catch (err) {
      res.status(422).json({ error: err instanceof Error ? err.message : 'Unable to inspect image metadata.' });
    }
  });

  // ---------------- Gemini Free-Tier AI Studio Routes ----------------
  const aiAnalyzeSchema = z.object({
    task: z.string().min(1),
    outputFormat: z.enum(['short', 'detailed', 'bullets', 'table', 'qa']).default('detailed'),
    documentText: z.string().min(1, 'Document text is empty.').max(200_000),
    secondaryDocumentText: z.string().max(200_000).optional(),
    question: z.string().max(2000).optional(),
    targetLanguage: z.string().max(80).optional(),
    fileName: z.string().max(180).optional(),
    modelMode: z.enum(['smart', 'fast']).optional(),
  });

  app.post('/api/ai/analyze', aiLimiter, async (req, res) => {
    const started = Date.now();
    try {
      const parsed = aiAnalyzeSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid AI request payload.' });
        return;
      }
      const result = await analyzeDocumentWithGemini({
        task: parsed.data.task as AiTaskId,
        outputFormat: parsed.data.outputFormat as AiOutputFormat,
        documentText: parsed.data.documentText,
        secondaryDocumentText: parsed.data.secondaryDocumentText,
        question: parsed.data.question,
        targetLanguage: parsed.data.targetLanguage,
        fileName: parsed.data.fileName,
        modelMode: parsed.data.modelMode as AiModelMode | undefined,
      });

      const auth = extractBearer(req);
      platformStore.recordEvent({
        toolId: `ai-${parsed.data.task}`,
        toolName: 'AI Document Assistant',
        fileName: parsed.data.fileName,
        success: true,
        durationMs: Date.now() - started,
        isAi: true,
        userId: auth?.sub,
      });
      res.json(result);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'AI analysis failed.';
      platformStore.recordEvent({
        toolId: 'ai-assistant',
        success: false,
        durationMs: Date.now() - started,
        isAi: true,
        errorMessage: msg,
      });
      res.status(500).json({ error: msg });
    }
  });

  // Live SSE streaming document analysis
  app.post('/api/ai/analyze-stream', aiLimiter, async (req, res) => {
    const started = Date.now();
    const parsed = aiAnalyzeSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid AI request payload.' });
      return;
    }

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    try {
      const stream = streamAnalyzeDocumentWithGemini({
        task: parsed.data.task as AiTaskId,
        outputFormat: parsed.data.outputFormat as AiOutputFormat,
        documentText: parsed.data.documentText,
        secondaryDocumentText: parsed.data.secondaryDocumentText,
        question: parsed.data.question,
        targetLanguage: parsed.data.targetLanguage,
        fileName: parsed.data.fileName,
        modelMode: parsed.data.modelMode as AiModelMode | undefined,
      });

      for await (const chunk of stream) {
        res.write(`data: ${JSON.stringify({ chunk })}\n\n`);
      }

      const auth = extractBearer(req);
      platformStore.recordEvent({
        toolId: `ai-${parsed.data.task}`,
        toolName: 'AI Document Studio',
        fileName: parsed.data.fileName,
        success: true,
        durationMs: Date.now() - started,
        isAi: true,
        userId: auth?.sub,
      });
      res.write(`data: ${JSON.stringify({ done: true })}\n\n`);
      res.end();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'AI streaming failed.';
      res.write(`data: ${JSON.stringify({ error: msg })}\n\n`);
      res.end();
    }
  });

  // Multi-turn streaming Chat with Document
  const aiChatSchema = z.object({
    documentText: z.string().min(1, 'Upload or paste a document first.').max(200_000),
    fileName: z.string().max(180).optional(),
    message: z.string().min(1, 'Enter a question or instruction.').max(4000),
    history: z
      .array(
        z.object({
          role: z.enum(['user', 'assistant']),
          content: z.string().max(12_000),
        })
      )
      .max(24)
      .default([]),
    modelMode: z.enum(['smart', 'fast']).optional(),
  });

  app.post('/api/ai/chat', aiLimiter, async (req, res) => {
    const started = Date.now();
    const parsed = aiChatSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid chat request.' });
      return;
    }

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    try {
      const stream = streamChatWithDocumentGemini({
        documentText: parsed.data.documentText,
        fileName: parsed.data.fileName,
        history: parsed.data.history,
        message: parsed.data.message,
        modelMode: parsed.data.modelMode as AiModelMode | undefined,
      });

      for await (const chunk of stream) {
        res.write(`data: ${JSON.stringify({ chunk })}\n\n`);
      }

      const auth = extractBearer(req);
      platformStore.recordEvent({
        toolId: 'ai-chat',
        toolName: 'AI Document Chat',
        fileName: parsed.data.fileName,
        success: true,
        durationMs: Date.now() - started,
        isAi: true,
        userId: auth?.sub,
      });
      res.write(`data: ${JSON.stringify({ done: true })}\n\n`);
      res.end();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'AI chat failed.';
      res.write(`data: ${JSON.stringify({ error: msg })}\n\n`);
      res.end();
    }
  });

  // Structured JSON / Table extraction (exportable to Excel, CSV, JSON)
  const aiExtractJsonSchema = z.object({
    documentText: z.string().min(1, 'Document text is empty.').max(200_000),
    preset: z
      .enum(['invoice', 'receipt', 'purchase-order', 'resume', 'contract', 'table-auto'])
      .default('table-auto'),
    customInstructions: z.string().max(1500).optional(),
    fileName: z.string().max(180).optional(),
    modelMode: z.enum(['smart', 'fast']).optional(),
  });

  app.post('/api/ai/extract-json', aiLimiter, async (req, res) => {
    const started = Date.now();
    try {
      const parsed = aiExtractJsonSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid extraction payload.' });
        return;
      }
      const result = await extractStructuredJsonWithGemini({
        documentText: parsed.data.documentText,
        preset: parsed.data.preset as StructuredExtractionPreset,
        customInstructions: parsed.data.customInstructions,
        fileName: parsed.data.fileName,
        modelMode: parsed.data.modelMode as AiModelMode | undefined,
      });
      const auth = extractBearer(req);
      platformStore.recordEvent({
        toolId: 'ai-data-extractor',
        toolName: 'AI Structured Data Extractor',
        fileName: parsed.data.fileName,
        success: true,
        durationMs: Date.now() - started,
        isAi: true,
        userId: auth?.sub,
      });
      res.json(result);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Structured extraction failed.';
      res.status(500).json({ error: msg });
    }
  });

  // Multimodal Vision AI (Receipts, Charts, Whiteboards, Scanned Images)
  app.post('/api/ai/vision', aiLimiter, upload.single('file'), async (req, res) => {
    const started = Date.now();
    try {
      if (!req.file || !req.file.buffer?.length) {
        res.status(400).json({ error: 'Please upload an image file for AI Vision analysis.' });
        return;
      }
      const mimeType = req.file.mimetype || 'image/png';
      if (!mimeType.startsWith('image/')) {
        res.status(400).json({ error: 'Please upload a valid image (PNG, JPG, WebP, GIF).' });
        return;
      }
      const modeRaw = String(req.body.mode || 'general');
      const allowedModes = ['general', 'extract-text', 'extract-table', 'receipt-invoice', 'chart-diagram'] as const;
      const mode = (allowedModes.includes(modeRaw as (typeof allowedModes)[number])
        ? modeRaw
        : 'general') as (typeof allowedModes)[number];

      const result = await analyzeImageWithGeminiVision({
        imageBase64: req.file.buffer.toString('base64'),
        mimeType,
        mode,
        prompt: req.body.prompt ? String(req.body.prompt).slice(0, 1500) : undefined,
      });

      const auth = extractBearer(req);
      platformStore.recordEvent({
        toolId: 'ai-vision',
        toolName: 'AI Vision Analyzer',
        fileName: sanitizeFilename(req.file.originalname),
        success: true,
        durationMs: Date.now() - started,
        isAi: true,
        userId: auth?.sub,
      });
      res.json(result);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'AI Vision analysis failed.';
      res.status(500).json({ error: msg });
    }
  });

  // Free-Tier Gemini TTS: Convert document text / AI summary into playable WAV audio
  const aiTtsSchema = z.object({
    text: z.string().min(1, 'Please provide text to narrate.').max(4500),
    voice: z.enum(['Kore', 'Puck', 'Charon', 'Fenrir', 'Zephyr']).default('Kore'),
    style: z.string().max(200).optional(),
  });

  app.post('/api/ai/tts', aiLimiter, async (req, res) => {
    const started = Date.now();
    try {
      const parsed = aiTtsSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid TTS request.' });
        return;
      }
      const { wavBuffer, model } = await synthesizeSpeechWithGemini({
        text: parsed.data.text,
        voice: parsed.data.voice as TtsVoiceName,
        style: parsed.data.style,
      });
      const auth = extractBearer(req);
      platformStore.recordEvent({
        toolId: 'ai-read-aloud',
        toolName: 'AI Document to Speech',
        success: true,
        durationMs: Date.now() - started,
        isAi: true,
        userId: auth?.sub,
      });
      res.setHeader('Content-Type', 'audio/wav');
      res.setHeader('X-AI-Model', model);
      res.setHeader('Content-Disposition', 'inline; filename="documaster_narration.wav"');
      res.send(wavBuffer);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Speech synthesis failed.';
      res.status(500).json({ error: msg });
    }
  });

  // Free-Tier Gemini Audio Transcription (MP3, WAV, M4A, WEBM, OGG)
  app.post('/api/ai/transcribe', aiLimiter, upload.single('file'), async (req, res) => {
    const started = Date.now();
    try {
      if (!req.file || !req.file.buffer?.length) {
        res.status(400).json({ error: 'Please upload or record an audio file to transcribe.' });
        return;
      }
      const rawMime = req.file.mimetype || 'audio/webm';
      const mimeType = rawMime.startsWith('audio/') || rawMime === 'video/webm'
        ? rawMime.replace('video/webm', 'audio/webm')
        : 'audio/mp3';
      const modeRaw = String(req.body.mode || 'clean');
      const mode = (['verbatim', 'clean', 'meeting-notes'].includes(modeRaw)
        ? modeRaw
        : 'clean') as 'verbatim' | 'clean' | 'meeting-notes';

      const result = await transcribeAudioWithGemini({
        audioBase64: req.file.buffer.toString('base64'),
        mimeType,
        mode,
        language: req.body.language ? String(req.body.language).slice(0, 60) : undefined,
      });
      const auth = extractBearer(req);
      platformStore.recordEvent({
        toolId: 'ai-audio-transcribe',
        toolName: 'AI Audio Transcriber',
        fileName: sanitizeFilename(req.file.originalname),
        success: true,
        durationMs: Date.now() - started,
        isAi: true,
        userId: auth?.sub,
      });
      res.json(result);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Audio transcription failed.';
      res.status(500).json({ error: msg });
    }
  });

  // PDF Editor Inline AI Copilot (single text block rewrite OR whole-page structured edit suggestions)
  const aiPdfEditSchema = z.discriminatedUnion('mode', [
    z.object({
      mode: z.literal('rewrite-block'),
      text: z.string().min(1).max(4000),
      action: z.enum(['fix-grammar', 'professional', 'shorten', 'expand', 'translate', 'custom']),
      targetLanguage: z.string().max(60).optional(),
      customPrompt: z.string().max(600).optional(),
    }),
    z.object({
      mode: z.literal('suggest-page-edits'),
      instruction: z.string().min(2).max(1200),
      spans: z
        .array(
          z.object({
            id: z.string().min(1).max(120),
            text: z.string().max(1500),
          })
        )
        .max(200),
    }),
  ]);

  app.post('/api/ai/pdf-edit', aiLimiter, async (req, res) => {
    const started = Date.now();
    try {
      const parsed = aiPdfEditSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid PDF AI edit request.' });
        return;
      }

      const auth = extractBearer(req);
      if (parsed.data.mode === 'rewrite-block') {
        const result = await aiRewritePdfBlock({
          text: parsed.data.text,
          action: parsed.data.action,
          targetLanguage: parsed.data.targetLanguage,
          customPrompt: parsed.data.customPrompt,
        });
        platformStore.recordEvent({
          toolId: 'pdf-editor-ai-rewrite',
          toolName: 'PDF AI Rewrite',
          success: true,
          durationMs: Date.now() - started,
          isAi: true,
          userId: auth?.sub,
        });
        res.json(result);
      } else {
        const result = await aiSuggestPdfPageEdits({
          spans: parsed.data.spans,
          instruction: parsed.data.instruction,
        });
        platformStore.recordEvent({
          toolId: 'pdf-editor-ai-page-edit',
          toolName: 'PDF AI Page Copilot',
          success: true,
          durationMs: Date.now() - started,
          isAi: true,
          userId: auth?.sub,
        });
        res.json(result);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'PDF AI editing failed.';
      res.status(500).json({ error: msg });
    }
  });

  app.post('/api/ai/handwriting', aiLimiter, upload.single('file'), async (req, res) => {
    const started = Date.now();
    try {
      if (!req.file || !req.file.buffer?.length) {
        res.status(400).json({ error: 'Please upload an image for handwriting recognition.' });
        return;
      }
      const mimeType = req.file.mimetype || 'image/png';
      if (!mimeType.startsWith('image/')) {
        res.status(400).json({ error: 'Only image files are supported for handwriting recognition.' });
        return;
      }
      const result = await recognizeHandwritingWithGemini({
        imageBase64: req.file.buffer.toString('base64'),
        mimeType,
        language: req.body.language ? String(req.body.language) : undefined,
      });
      const auth = extractBearer(req);
      platformStore.recordEvent({
        toolId: 'ocr-handwriting',
        toolName: 'Handwriting Recognition',
        fileName: sanitizeFilename(req.file.originalname),
        success: true,
        durationMs: Date.now() - started,
        isAi: true,
        userId: auth?.sub,
      });
      res.json(result);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Handwriting recognition failed.';
      res.status(500).json({ error: msg });
    }
  });

  // ---------------- User Account Routes ----------------
  app.post('/api/auth/register', authLimiter, (req, res) => {
    try {
      const schema = z.object({
        name: z.string().min(1).max(80),
        email: z.string().email(),
        password: z.string().min(8).max(128),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid registration fields.' });
        return;
      }
      const result = platformStore.registerUser(parsed.data.name, parsed.data.email, parsed.data.password);
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Registration failed.' });
    }
  });

  app.post('/api/auth/login', authLimiter, (req, res) => {
    try {
      const schema = z.object({
        email: z.string().email(),
        password: z.string().min(1),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Please provide a valid email and password.' });
        return;
      }
      const result = platformStore.loginUser(parsed.data.email, parsed.data.password);
      res.json(result);
    } catch (err) {
      res.status(401).json({ error: err instanceof Error ? err.message : 'Login failed.' });
    }
  });

  app.get('/api/auth/me', requireAuth, (req, res) => {
    const user = platformStore.users.get(req.authUser!.sub);
    if (!user) {
      res.status(404).json({ error: 'User not found.' });
      return;
    }
    res.json({ user: platformStore.toPublicUser(user) });
  });

  app.patch('/api/auth/preferences', requireAuth, (req, res) => {
    const user = platformStore.users.get(req.authUser!.sub);
    if (!user) {
      res.status(404).json({ error: 'User not found.' });
      return;
    }
    const schema = z.object({
      name: z.string().min(1).max(80).optional(),
      favorites: z.array(z.string().max(80)).max(60).optional(),
      recentTools: z.array(z.string().max(80)).max(20).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid preference data.' });
      return;
    }
    if (parsed.data.name) user.name = parsed.data.name;
    if (parsed.data.favorites) user.favorites = parsed.data.favorites;
    if (parsed.data.recentTools) user.recentTools = parsed.data.recentTools;
    res.json({ user: platformStore.toPublicUser(user) });
  });

  // ---------------- Admin Dashboard Routes (Role-Protected) ----------------
  app.get('/api/admin/status', (_req, res) => {
    res.json(platformStore.isAdminConfigured());
  });

  app.post('/api/admin/claim', authLimiter, (req, res) => {
    try {
      const schema = z.object({
        email: z.string().email().default('admin@documaster.app'),
        password: z.string().min(8).max(128),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Provide a valid email and an 8+ character password.' });
        return;
      }
      const result = platformStore.claimAdmin(parsed.data.email, parsed.data.password);
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to claim admin access.' });
    }
  });

  app.post('/api/admin/login', authLimiter, (req, res) => {
    try {
      const passcode = String(req.body.passcode || '');
      const result = platformStore.loginAdmin(passcode);
      res.json(result);
    } catch (err) {
      res.status(401).json({ error: err instanceof Error ? err.message : 'Admin authentication failed.' });
    }
  });

  app.get('/api/admin/overview', requireAdmin, (_req, res) => {
    const users = Array.from(platformStore.users.values()).map((u) => platformStore.toPublicUser(u));
    const avgDurationMs =
      platformStore.stats.totalConversions > 0
        ? Math.round(platformStore.stats.totalDurationMs / platformStore.stats.totalConversions)
        : 0;
    res.json({
      stats: {
        ...platformStore.stats,
        totalUsers: users.length,
        avgDurationMs,
      },
      users,
      config: platformStore.getPublicSiteConfig(),
    });
  });

  app.put('/api/admin/branding', requireAdmin, (req, res) => {
    const schema = z.object({
      appName: z.string().min(1).max(60),
      tagline: z.string().max(140),
      ownerName: z.string().min(1).max(100).optional().default('Mausam Kumar'),
      primaryColor: z.string().regex(/^#[0-9a-fA-F]{6}$/),
      logoDataUrl: z.string().max(300_000).optional().default(''),
      faviconUrl: z.string().max(300_000).optional().default('/icon.svg'),
      heroHeading: z.string().min(1).max(140),
      heroSubheading: z.string().max(320),
      footerNote: z.string().max(320),
      contactEmail: z.string().email(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid branding values.' });
      return;
    }
    platformStore.branding = parsed.data;
    res.json({ branding: platformStore.branding });
  });

  app.put('/api/admin/plans', requireAdmin, (req, res) => {
    const tierSchema = z.object({
      name: z.string().min(1).max(60),
      audience: z.string().max(100),
      priceMonthlyUsd: z.number().min(0).max(9999),
      priceMonthlyInr: z.number().min(0).max(999999),
      maxFileSizeMb: z.number().min(1).max(2048),
      maxBatchFiles: z.number().min(1).max(500),
      dailyConversions: z.number().min(1).max(100000),
      aiRequestsPerDay: z.number().min(0).max(100000),
    });
    const parsed = z.object({ free: tierSchema, premium: tierSchema }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid subscription tier values.' });
      return;
    }
    platformStore.plans = parsed.data;
    res.json({ plans: platformStore.plans });
  });

  app.put('/api/admin/tools/:toolId', requireAdmin, (req, res) => {
    const toolId = String(req.params.toolId).slice(0, 80);
    const schema = z.object({
      enabled: z.boolean().optional(),
      name: z.string().min(1).max(80).optional(),
      description: z.string().max(260).optional(),
      popular: z.boolean().optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid tool settings.' });
      return;
    }
    platformStore.toolOverrides[toolId] = {
      ...platformStore.toolOverrides[toolId],
      ...parsed.data,
    };
    res.json({ toolOverrides: platformStore.toolOverrides });
  });

  app.put('/api/admin/content', requireAdmin, (req, res) => {
    const schema = z.object({
      faqs: z
        .array(
          z.object({
            id: z.string().min(1),
            question: z.string().min(1).max(240),
            answer: z.string().min(1).max(1200),
          })
        )
        .max(30),
      privacyPolicy: z.string().min(10).max(8000),
      termsOfService: z.string().min(10).max(8000),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid content fields.' });
      return;
    }
    platformStore.faqs = parsed.data.faqs;
    platformStore.privacyPolicy = parsed.data.privacyPolicy;
    platformStore.termsOfService = parsed.data.termsOfService;
    res.json({ ok: true });
  });

  app.patch('/api/admin/users/:userId', requireAdmin, (req, res) => {
    const target = platformStore.users.get(String(req.params.userId));
    if (!target) {
      res.status(404).json({ error: 'User not found.' });
      return;
    }
    const schema = z.object({
      suspended: z.boolean().optional(),
      role: z.enum(['user', 'admin']).optional(),
      plan: z.enum(['free', 'premium']).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid user update.' });
      return;
    }
    if (parsed.data.suspended !== undefined) target.suspended = parsed.data.suspended;
    if (parsed.data.role !== undefined) target.role = parsed.data.role;
    if (parsed.data.plan !== undefined) target.plan = parsed.data.plan;
    res.json({ user: platformStore.toPublicUser(target) });
  });

  // ---------------- Frontend Mounting (Vite dev / Production dist) ----------------
  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir, { index: false }));
    app.get(/\/assets\/([^/]+)$/, (req, res, next) => {
      const candidate = path.join(distDir, 'assets', path.basename(req.params[0] || ''));
      if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
        res.sendFile(candidate);
        return;
      }
      next();
    });
    app.get(/\/(icon\.svg|apple-touch-icon\.png|pdf\.worker\.min\.mjs|manifest\.webmanifest|registerSW\.js|sw\.js|workbox-[^/]+\.js|pwa-[^/]+\.png)$/, (req, res, next) => {
      const candidate = path.join(distDir, path.basename(req.params[0] || ''));
      if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
        res.sendFile(candidate);
        return;
      }
      next();
    });
    app.use((_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`DocuMaster server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start DocuMaster server:', err);
  process.exit(1);
});
