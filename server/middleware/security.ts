import crypto from 'crypto';
import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import type { NextFunction, Request, Response } from 'express';

export const TEMP_ROOT = path.join(os.tmpdir(), 'documaster-tmp');

// Ensure temp directory exists and periodically purge stale temp folders (> 10 minutes old)
export async function initTempStorage(): Promise<void> {
  await fs.mkdir(TEMP_ROOT, { recursive: true });
  setInterval(() => {
    void cleanupStaleTempDirs(10 * 60 * 1000);
  }, 5 * 60 * 1000).unref();
}

export async function cleanupStaleTempDirs(maxAgeMs: number): Promise<void> {
  try {
    const entries = await fs.readdir(TEMP_ROOT, { withFileTypes: true });
    const now = Date.now();
    for (const entry of entries) {
      const fullPath = path.resolve(TEMP_ROOT, entry.name);
      if (!fullPath.startsWith(TEMP_ROOT + path.sep)) continue;
      try {
        const stat = await fs.stat(fullPath);
        if (now - stat.mtimeMs > maxAgeMs) {
          await fs.rm(fullPath, { recursive: true, force: true });
        }
      } catch {
        // Ignore already removed entries
      }
    }
  } catch {
    // Ignore if root does not exist yet
  }
}

/**
 * Creates a unique isolated temporary directory and guarantees deletion once fn completes.
 */
export async function withTempDir<T>(fn: (dir: string) => Promise<T>): Promise<T> {
  await fs.mkdir(TEMP_ROOT, { recursive: true });
  const id = crypto.randomUUID();
  const dir = path.resolve(TEMP_ROOT, id);
  if (!dir.startsWith(TEMP_ROOT + path.sep)) {
    throw new Error('Invalid temporary directory path');
  }
  await fs.mkdir(dir, { recursive: true });
  try {
    return await fn(dir);
  } finally {
    await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

/**
 * Sanitizes an untrusted filename so it cannot contain path separators or unsafe characters.
 */
export function sanitizeFilename(raw: string, fallback = 'document'): string {
  const base = path.basename(raw || fallback);
  const cleaned = base
    .replace(/[^a-zA-Z0-9._-]/g, '_')
    .replace(/\.{2,}/g, '.')
    .replace(/^\.+/, '')
    .slice(0, 120);
  return cleaned || fallback;
}

/**
 * Verifies PDF magic bytes (%PDF-) to guard against masqueraded uploads.
 */
export function isPdfBuffer(buf: Buffer): boolean {
  if (!buf || buf.length < 5) return false;
  return buf.subarray(0, 5).toString('ascii') === '%PDF-';
}

interface RateEntry {
  count: number;
  resetAt: number;
}

/**
 * Lightweight in-memory sliding-window rate limiter per client IP and bucket.
 */
export function createRateLimiter(options: { windowMs: number; max: number; bucket: string }) {
  const store = new Map<string, RateEntry>();
  setInterval(() => {
    const now = Date.now();
    for (const [k, v] of store.entries()) {
      if (v.resetAt <= now) store.delete(k);
    }
  }, options.windowMs).unref();

  return (req: Request, res: Response, next: NextFunction) => {
    const ip = req.ip || req.socket.remoteAddress || 'unknown';
    const key = `${options.bucket}:${ip}`;
    const now = Date.now();
    const existing = store.get(key);
    if (!existing || existing.resetAt <= now) {
      store.set(key, { count: 1, resetAt: now + options.windowMs });
      next();
      return;
    }
    if (existing.count >= options.max) {
      res.status(429).json({
        error: 'Rate limit exceeded. Please wait a moment before trying again.',
      });
      return;
    }
    existing.count += 1;
    next();
  };
}
