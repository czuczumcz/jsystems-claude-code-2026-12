import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { FORM_MESSAGES } from "@/shared";
import {
  compressImage,
  detectImageFormat,
  processUpload,
  readCaseImage,
  storeCaseImage,
  validateUpload,
} from "@/server/images";

const LIMITS = { maxUploadBytes: 10 * 1024 * 1024, maxSidePx: 1568, maxModelBytes: 1024 * 1024 };
const IMAGES_DIR = path.resolve(__dirname, "../../../../assets/example-images");
const FILES = ["laptop-1.png", "laptop-2.webp", "phone-1.jpg", "phone-2.jpeg", "phone-3.jpeg"];

const load = (name: string) => readFile(path.join(IMAGES_DIR, name));
const isJpeg = (b: Buffer) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;

let dataDir: string;
beforeAll(async () => {
  dataDir = await mkdtemp(path.join(tmpdir(), "dc-images-"));
});
afterAll(async () => {
  await rm(dataDir, { recursive: true, force: true });
});

describe("detectImageFormat", () => {
  it("detects by content, not extension", async () => {
    expect(detectImageFormat(await load("laptop-1.png"))).toBe("jpeg");
    expect(detectImageFormat(await load("laptop-2.webp"))).toBe("webp");
    expect(detectImageFormat(await sharp({ create: { width: 4, height: 4, channels: 3, background: "#808080" } }).png().toBuffer())).toBe("png");
  });
  it("returns null for text and tiny buffers", () => {
    expect(detectImageFormat(Buffer.from("hello world, not an image"))).toBeNull();
    expect(detectImageFormat(Buffer.alloc(0))).toBeNull();
    expect(detectImageFormat(Buffer.from([0xff, 0xd8]))).toBeNull();
  });
});

describe("validateUpload", () => {
  it("accepts real images", async () => {
    expect(validateUpload(await load("laptop-1.png"), LIMITS)).toEqual({ ok: true, format: "jpeg" });
    expect(validateUpload(await load("laptop-2.webp"), LIMITS)).toEqual({ ok: true, format: "webp" });
  });
  it("rejects text with 415 IMAGE_FORMAT", () => {
    expect(validateUpload(Buffer.from("just some text"), LIMITS)).toEqual({
      ok: false,
      status: 415,
      code: "IMAGE_FORMAT",
      messagePl: FORM_MESSAGES.imageFormat,
    });
  });
  it("rejects 11 MB with 413 before looking at content", () => {
    const res = validateUpload(Buffer.alloc(11 * 1024 * 1024), LIMITS);
    expect(res).toEqual({ ok: false, status: 413, code: "IMAGE_TOO_LARGE", messagePl: FORM_MESSAGES.imageTooLarge });
  });
  it("accepts exactly the limit", async () => {
    const buf = await load("phone-2.jpeg");
    expect(validateUpload(buf, { ...LIMITS, maxUploadBytes: buf.length }).ok).toBe(true);
    expect(validateUpload(buf, { ...LIMITS, maxUploadBytes: buf.length - 1 })).toMatchObject({ ok: false, status: 413 });
  });
});

describe("compressImage with the real example images", () => {
  for (const name of FILES) {
    it(`${name} ends up as a JPEG within limits`, async () => {
      const input = await load(name);
      const out = await compressImage(input, LIMITS);
      const meta = await sharp(out.buffer).metadata();
      console.log(`${name}: in ${input.length} B -> out ${out.bytes} B, ${out.width}x${out.height}, q${out.quality}`);
      expect(isJpeg(out.buffer)).toBe(true);
      expect(meta.format).toBe("jpeg");
      expect(meta.exif).toBeUndefined();
      expect(Math.max(out.width, out.height)).toBeLessThanOrEqual(1568);
      expect(out.bytes).toBe(out.buffer.length);
      expect(out.bytes).toBeLessThanOrEqual(LIMITS.maxModelBytes);
      expect(meta.width).toBe(out.width);
      expect(meta.height).toBe(out.height);
      expect(out.quality).toBeGreaterThanOrEqual(50);
      expect(out.quality).toBeLessThanOrEqual(82);
    });
  }

  it("does not enlarge a tiny image", async () => {
    const tiny = await sharp({ create: { width: 40, height: 30, channels: 3, background: "#336699" } }).png().toBuffer();
    const out = await compressImage(tiny, LIMITS);
    expect(out.width).toBe(40);
    expect(out.height).toBe(30);
  });

  it("auto-rotates by EXIF orientation and strips metadata", async () => {
    const oriented = await sharp({ create: { width: 200, height: 100, channels: 3, background: "#aa5500" } })
      .jpeg()
      .withMetadata({ orientation: 6 })
      .toBuffer();
    expect((await sharp(oriented).metadata()).orientation).toBe(6);
    const out = await compressImage(oriented, LIMITS);
    expect(out.width).toBe(100);
    expect(out.height).toBe(200);
    const meta = await sharp(out.buffer).metadata();
    expect(meta.orientation).toBeUndefined();
    expect(meta.exif).toBeUndefined();
  });

  it("lowers quality in 8-point steps (min 50) to fit a tight byte budget", async () => {
    const input = await load("laptop-1.png");
    const out = await compressImage(input, { ...LIMITS, maxModelBytes: 150 * 1024 });
    expect([82, 74, 66, 58, 50]).toContain(out.quality);
    expect(out.quality).toBeLessThan(82);
    expect(out.bytes).toBeLessThanOrEqual(150 * 1024);
  });

  it("stops at quality 50 when the budget is unreachable", async () => {
    const out = await compressImage(await load("laptop-1.png"), { ...LIMITS, maxModelBytes: 10 });
    expect(out.quality).toBe(50);
  });
});

describe("processUpload + storage", () => {
  it("returns metadata and propagates validation errors", async () => {
    const input = await load("laptop-1.png");
    const res = await processUpload(input, LIMITS);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.originalType).toBe("jpeg");
    expect(res.originalBytes).toBe(input.length);
    expect(res.sha256).toBe(createHash("sha256").update(res.buffer).digest("hex"));
    expect(res.bytes).toBeLessThanOrEqual(LIMITS.maxModelBytes);

    expect(await processUpload(Buffer.from("text"), LIMITS)).toMatchObject({ ok: false, status: 415, code: "IMAGE_FORMAT" });
    expect(await processUpload(Buffer.alloc(11 * 1024 * 1024), LIMITS)).toMatchObject({ ok: false, status: 413, code: "IMAGE_TOO_LARGE" });
  });

  it("stores uploads/{caseId}.jpg, creating dirs, and reads it back", async () => {
    const res = await processUpload(await load("phone-1.jpg"), LIMITS);
    if (!res.ok) throw new Error("expected ok");
    const stored = await storeCaseImage(dataDir, "case-123", res);
    expect(stored.relativePath).toBe("uploads/case-123.jpg");
    const abs = path.join(dataDir, stored.relativePath);
    expect((await stat(abs)).isFile()).toBe(true);
    const onDisk = await readFile(abs);
    expect(createHash("sha256").update(onDisk).digest("hex")).toBe(stored.sha256);
    expect(stored.sha256).toBe(res.sha256);
    expect((await readCaseImage(dataDir, stored.relativePath)).equals(res.buffer)).toBe(true);
  });

  it("rejects unsafe case ids and paths", async () => {
    const res = await processUpload(await load("phone-2.jpeg"), LIMITS);
    if (!res.ok) throw new Error("expected ok");
    await expect(storeCaseImage(dataDir, "../evil", res)).rejects.toThrow();
    await expect(readCaseImage(dataDir, "../secret.txt")).rejects.toThrow();
  });
});
