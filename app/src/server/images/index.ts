import "server-only";
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";
import { FORM_MESSAGES, type ImageFormat } from "@/shared";

// Upload validation, compression and storage (D-001-6, AC-10, AC-13).

export interface ImageLimits {
  maxUploadBytes: number;
  maxSidePx: number;
  maxModelBytes: number;
}

export type ValidationResult =
  | { ok: true; format: ImageFormat }
  | { ok: false; status: 413 | 415; code: "IMAGE_TOO_LARGE" | "IMAGE_FORMAT"; messagePl: string };

export interface CompressedImage {
  buffer: Buffer;
  width: number;
  height: number;
  bytes: number;
  quality: number;
}

export type ProcessedUpload =
  | (CompressedImage & { ok: true; originalType: ImageFormat; originalBytes: number; sha256: string })
  | Extract<ValidationResult, { ok: false }>;

const START_QUALITY = 82;
const QUALITY_STEP = 8;
const MIN_QUALITY = 50;

export function sha256Hex(buf: Buffer): string {
  return createHash("sha256").update(buf).digest("hex");
}

/** Detects JPEG/PNG/WebP from magic bytes only. */
export function detectImageFormat(buf: Buffer): ImageFormat | null {
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "jpeg";
  if (
    buf.length >= 8 &&
    buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47 &&
    buf[4] === 0x0d && buf[5] === 0x0a && buf[6] === 0x1a && buf[7] === 0x0a
  ) {
    return "png";
  }
  if (buf.length >= 12 && buf.toString("ascii", 0, 4) === "RIFF" && buf.toString("ascii", 8, 12) === "WEBP") return "webp";
  return null;
}

/** Size is checked before any decoding. */
export function validateUpload(buf: Buffer, limits: Pick<ImageLimits, "maxUploadBytes">): ValidationResult {
  if (buf.length > limits.maxUploadBytes) {
    return { ok: false, status: 413, code: "IMAGE_TOO_LARGE", messagePl: FORM_MESSAGES.imageTooLarge };
  }
  const format = detectImageFormat(buf);
  if (!format) return { ok: false, status: 415, code: "IMAGE_FORMAT", messagePl: FORM_MESSAGES.imageFormat };
  return { ok: true, format };
}

/** Auto-rotate by EXIF, strip metadata, fit inside maxSidePx (no upscaling), JPEG q82 stepping down by 8 to min 50. */
export async function compressImage(
  buf: Buffer,
  limits: Pick<ImageLimits, "maxSidePx" | "maxModelBytes">,
): Promise<CompressedImage> {
  // sharp drops metadata (incl. EXIF) by default; autoOrient bakes the orientation into the pixels.
  const base = sharp(buf).autoOrient().resize(limits.maxSidePx, limits.maxSidePx, { fit: "inside", withoutEnlargement: true });
  let quality = START_QUALITY;
  for (;;) {
    const { data, info } = await base.clone().jpeg({ quality }).toBuffer({ resolveWithObject: true });
    if (data.length <= limits.maxModelBytes || quality <= MIN_QUALITY) {
      return { buffer: data, width: info.width, height: info.height, bytes: data.length, quality };
    }
    quality = Math.max(MIN_QUALITY, quality - QUALITY_STEP);
  }
}

export async function processUpload(buf: Buffer, limits: ImageLimits): Promise<ProcessedUpload> {
  const v = validateUpload(buf, limits);
  if (!v.ok) return v;
  const compressed = await compressImage(buf, limits);
  return { ok: true, ...compressed, originalType: v.format, originalBytes: buf.length, sha256: sha256Hex(compressed.buffer) };
}

const CASE_ID_RE = /^[A-Za-z0-9_-]+$/;

export async function storeCaseImage(
  dataDir: string,
  caseId: string,
  processed: Pick<CompressedImage, "buffer">,
): Promise<{ relativePath: string; sha256: string }> {
  if (!CASE_ID_RE.test(caseId)) throw new Error("Invalid case id");
  const relativePath = `uploads/${caseId}.jpg`;
  const abs = path.join(dataDir, relativePath);
  await mkdir(path.dirname(abs), { recursive: true });
  await writeFile(abs, processed.buffer);
  return { relativePath, sha256: sha256Hex(processed.buffer) };
}

export async function readCaseImage(dataDir: string, relativePath: string): Promise<Buffer> {
  const root = path.resolve(dataDir);
  const abs = path.resolve(root, relativePath);
  if (!abs.startsWith(root + path.sep)) throw new Error("Path escapes data dir");
  return readFile(abs);
}
