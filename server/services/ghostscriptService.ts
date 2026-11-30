import { execFile } from 'child_process';
import fs from 'fs/promises';
import path from 'path';
import { promisify } from 'util';
import { withTempDir } from '../middleware/security.ts';

const execFileAsync = promisify(execFile);
const GS_BIN = '/usr/bin/gs';

async function runGs(args: string[]): Promise<void> {
  try {
    await execFileAsync(GS_BIN, args, {
      timeout: 60_000,
      maxBuffer: 10 * 1024 * 1024,
    });
  } catch (err: unknown) {
    const error = err as { stderr?: string; message?: string };
    const stderr = (error.stderr || error.message || '').toLowerCase();
    if (stderr.includes('password') || stderr.includes('encrypted') || stderr.includes('invalidfileaccess')) {
      throw new Error('The PDF is password-protected or the supplied password is incorrect.');
    }
    throw new Error(`PDF engine error: ${(error.stderr || error.message || 'Processing failed').slice(0, 260)}`);
  }
}

export type CompressionPreset = 'low' | 'recommended' | 'high' | 'custom';

export async function compressPdfBuffer(
  inputBuffer: Buffer,
  options: {
    preset: CompressionPreset;
    customDpi?: number;
    grayscale?: boolean;
    monochrome?: boolean;
    linearize?: boolean;
  }
): Promise<{ buffer: Buffer; originalSize: number; compressedSize: number; warning?: string }> {
  return withTempDir(async (dir) => {
    const inPath = path.join(dir, 'input.pdf');
    const outPath = path.join(dir, 'output.pdf');
    await fs.writeFile(inPath, inputBuffer);

    const presetMap: Record<CompressionPreset, string> = {
      low: '/prepress',
      recommended: '/ebook',
      high: '/screen',
      custom: '/ebook',
    };

    const args = [
      '-sDEVICE=pdfwrite',
      '-dCompatibilityLevel=1.5',
      `-dPDFSETTINGS=${presetMap[options.preset]}`,
      '-dNOPAUSE',
      '-dQUIET',
      '-dBATCH',
      '-dDetectDuplicateImages=true',
      '-dCompressFonts=true',
      '-dSubsetFonts=true',
    ];

    if (options.preset === 'custom' && options.customDpi) {
      const dpi = Math.max(50, Math.min(300, Math.round(options.customDpi)));
      args.push(
        '-dDownsampleColorImages=true',
        `-dColorImageResolution=${dpi}`,
        '-dDownsampleGrayImages=true',
        `-dGrayImageResolution=${dpi}`,
        '-dDownsampleMonoImages=true',
        `-dMonoImageResolution=${Math.max(dpi, 150)}`
      );
    }

    if (options.grayscale || options.monochrome) {
      args.push(
        '-sColorConversionStrategy=Gray',
        '-dProcessColorModel=/DeviceGray'
      );
    }

    if (options.linearize) {
      args.push('-dFastWebView=true');
    }

    args.push(`-sOutputFile=${outPath}`, inPath);

    await runGs(args);
    const outBuffer = await fs.readFile(outPath);
    if (!outBuffer || outBuffer.length < 100) {
      throw new Error('Output PDF verification failed: resulting file was empty or invalid.');
    }

    let warning: string | undefined;
    if (outBuffer.length >= inputBuffer.length && !options.grayscale && !options.monochrome && !options.linearize) {
      warning = 'This PDF is already tightly compressed or contains mostly vector text; further size reduction was minimal.';
    }

    return {
      buffer: outBuffer,
      originalSize: inputBuffer.length,
      compressedSize: outBuffer.length,
      warning,
    };
  });
}

export async function protectPdfBuffer(
  inputBuffer: Buffer,
  options: {
    userPassword: string;
    ownerPassword?: string;
    allowPrinting: boolean;
    allowCopying: boolean;
    allowEditing: boolean;
  }
): Promise<Buffer> {
  return withTempDir(async (dir) => {
    const inPath = path.join(dir, 'input.pdf');
    const outPath = path.join(dir, 'protected.pdf');
    await fs.writeFile(inPath, inputBuffer);

    // PDF permissions bitmask (signed 32-bit for PDF 1.4/1.5 EncryptionR=3)
    // Base -3904 disables all optional permissions; add bits for allowed capabilities:
    // +4 (print), +8 (modify), +16 (copy), +32 (annotations), +2048 (high-res print)
    let perms = -3904;
    if (options.allowPrinting) perms += 4 + 2048;
    if (options.allowEditing) perms += 8 + 32;
    if (options.allowCopying) perms += 16;

    const ownerPwd = options.ownerPassword && options.ownerPassword.trim()
      ? options.ownerPassword.trim()
      : `${options.userPassword}_owner`;

    const args = [
      '-sDEVICE=pdfwrite',
      '-dCompatibilityLevel=1.5',
      '-dNOPAUSE',
      '-dQUIET',
      '-dBATCH',
      '-dEncryptionR=3',
      '-dKeyLength=128',
      `-dPermissions=${perms}`,
      `-sOwnerPassword=${ownerPwd}`,
      `-sUserPassword=${options.userPassword}`,
      `-sOutputFile=${outPath}`,
      inPath,
    ];

    await runGs(args);
    const outBuffer = await fs.readFile(outPath);
    if (!outBuffer || outBuffer.length < 100) {
      throw new Error('Failed to generate encrypted PDF output.');
    }
    return outBuffer;
  });
}

export async function unlockPdfBuffer(
  inputBuffer: Buffer,
  password: string
): Promise<Buffer> {
  if (!password) {
    throw new Error('You must provide the authorized password to remove PDF protection.');
  }
  return withTempDir(async (dir) => {
    const inPath = path.join(dir, 'locked.pdf');
    const outPath = path.join(dir, 'unlocked.pdf');
    await fs.writeFile(inPath, inputBuffer);

    const args = [
      '-sDEVICE=pdfwrite',
      '-dNOPAUSE',
      '-dQUIET',
      '-dBATCH',
      `-sPDFPassword=${password}`,
      `-sOutputFile=${outPath}`,
      inPath,
    ];

    await runGs(args);
    const outBuffer = await fs.readFile(outPath);
    if (!outBuffer || outBuffer.length < 100) {
      throw new Error('Unable to unlock PDF. Please verify that the password is correct.');
    }
    return outBuffer;
  });
}
